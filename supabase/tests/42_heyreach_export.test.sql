begin;
select no_plan();
grant provena_web to postgres with inherit false, set true;
grant authenticated to postgres with inherit false, set true;
create function pg_temp.exp_id(n integer) returns uuid language sql immutable as $f$
 select ('00000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$f$;
insert into auth.users(id) values(pg_temp.exp_id(42001)),(pg_temp.exp_id(42002));
select ok((select not public and file_size_limit=5242880 and allowed_mime_types=array['text/csv'] from storage.buckets where id='heyreach-exports'),'CSV bucket is private, MIME restricted and capped at 5 MiB');
set local role provena_migrator;
select ok(exists(select 1 from app.schema_revisions where revision='20260907103253' and minimum_runtime_revision='20260907053807'),'M6 records its additive revision and retains worker/database runtime floor');
select ok(exists(select 1 from app.schema_revisions where revision='20260908024000' and minimum_runtime_revision='20260908022000'),'PUB-08 records the exact Members summary contract and retains the Campaign runtime floor');
select ok(exists(select 1 from app.schema_revisions where revision='20260908070000' and minimum_runtime_revision='20260908022000'),'PS27 records exact member export lineage and retains the Campaign runtime floor');
select ok((select relrowsecurity from pg_catalog.pg_class where oid='app.exports'::regclass) and (select relrowsecurity from pg_catalog.pg_class where oid='app.export_rows'::regclass),'both immutable export tables retain RLS');
select ok(pg_catalog.has_table_privilege('provena_backup','app.exports','SELECT') and pg_catalog.has_table_privilege('provena_backup','app.export_rows','SELECT'),'backup retains immutable metadata');
select ok(not pg_catalog.has_table_privilege('provena_web','app.exports','INSERT') and not pg_catalog.has_table_privilege('authenticated','app.export_rows','SELECT'),'product callers receive no direct export table access');
select ok(pg_catalog.has_function_privilege('provena_web','private.'||signature,'EXECUTE')
 and not pg_catalog.has_function_privilege('provena_worker','private.'||signature,'EXECUTE')
 and not pg_catalog.has_function_privilege('authenticated','private.'||signature,'EXECUTE'), 'web-only exact signature '||signature)
 from pg_catalog.unnest(array['load_heyreach_export_replay(uuid,uuid,uuid,jsonb,uuid)','load_heyreach_export_candidates(uuid,uuid,uuid,jsonb)',
 'create_heyreach_export(uuid,uuid,uuid,jsonb,jsonb,uuid,text,text,bigint,uuid,uuid)', 'load_heyreach_export_download(uuid,uuid,uuid,uuid)','load_heyreach_exports(uuid,uuid,uuid)']) as s(signature);
select ok(not pg_catalog.has_function_privilege('provena_web','private.'||signature,'EXECUTE')
 and not pg_catalog.has_function_privilege('authenticated','private.'||signature,'EXECUTE'), 'internal helper is ungranted '||signature)
 from pg_catalog.unnest(array['heyreach_export_scope(jsonb)','heyreach_export_request_hash(uuid,jsonb)','heyreach_export_population(uuid,jsonb)','heyreach_export_receipt(uuid,jsonb)','protect_heyreach_export_artifact()']) as s(signature);
select ok(pg_catalog.has_function_privilege('authenticated','private.authorize_heyreach_export_object(uuid,text,text)','EXECUTE')
 and not pg_catalog.has_function_privilege('provena_web','private.authorize_heyreach_export_object(uuid,text,text)','EXECUTE'),'object authorization is authenticated-only');
select is((select count(*)::integer from pg_catalog.pg_policies where schemaname='storage' and tablename='objects' and policyname like 'heyreach_exports_%'),2,'only SELECT and INSERT policies exist');
select ok(not exists(select 1 from pg_catalog.pg_policies where schemaname='storage' and tablename='objects' and policyname like 'heyreach_exports_%' and cmd not in('SELECT','INSERT')),'no update or delete Storage policy');

insert into app.members(id,auth_user_id,email,display_name) values
 (pg_temp.exp_id(42011),pg_temp.exp_id(42001),'export-cpl@example.test','Export synthetic CPL'),
 (pg_temp.exp_id(42012),pg_temp.exp_id(42002),'export-revoked@example.test','Revoked synthetic CPL');
update app.members set status='revoked',revoked_at=now() where id=pg_temp.exp_id(42012);
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
 (pg_temp.exp_id(42021),'Export Company','export-test','UTC',pg_temp.exp_id(42011)),
 (pg_temp.exp_id(42022),'Other Export Company','export-other-test','UTC',pg_temp.exp_id(42011));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
 (pg_temp.exp_id(42101),pg_temp.exp_id(42021),'Export Role','active','UTC',pg_temp.exp_id(42011)),
 (pg_temp.exp_id(42102),pg_temp.exp_id(42022),'Other Role','active','UTC',pg_temp.exp_id(42011));
insert into app.campaigns(id,company_id,role_id,created_by_member_id)
 select pg_temp.exp_id(42400+n),pg_temp.exp_id(42020+n),pg_temp.exp_id(42100+n),pg_temp.exp_id(42011) from generate_series(1,2) s(n);
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash)
 select pg_temp.exp_id(42500+n),pg_temp.exp_id(42400+n),pg_temp.exp_id(42020+n),1,1,pg_temp.exp_id(42011),'cpl_edited',repeat('a',64) from generate_series(1,2) s(n);
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
 select pg_temp.exp_id(42500+n),step.position,step.day_offset,step.subject,'<p>Synthetic copy.</p>','[]'
 from generate_series(1,2) s(n) cross join(values(1,0,'Synthetic subject'),(2,3,null)) step(position,day_offset,subject);
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash)
 select pg_temp.exp_id(42600+n),pg_temp.exp_id(42400+least(n,2)),pg_temp.exp_id(42500+least(n,2)),pg_temp.exp_id(42011),'export-fixture-'||n,now(),repeat('b',64) from generate_series(1,2) s(n);
create temporary table exp_candidates(slot integer primary key,person_id uuid,candidacy_id uuid,membership_id uuid) on commit drop;
insert into exp_candidates select n,pg_temp.exp_id(43000+n),null,pg_temp.exp_id(44000+n) from generate_series(1,55) s(n);
insert into app.people(id,full_name,first_name,last_name,current_company_name,current_title,country_code)
 select person_id,case when slot=1 then 'AAA Exported' else 'Synthetic '||lpad(slot::text,3,'0') end,'Synthetic','Candidate','Example, Inc.','Engineer','CA' from exp_candidates;
update exp_candidates as fixture set candidacy_id=opened.candidacy_id from (
 select fixture.slot,result.candidacy_id from exp_candidates fixture cross join lateral private.open_candidacy(
  case when fixture.slot=55 then pg_temp.exp_id(42102) else pg_temp.exp_id(42101) end,fixture.person_id,'system',null,null,null,null,'export_fixture',null,now(),null,null) result
) opened where fixture.slot=opened.slot;
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,first_seen_at,last_seen_at)
 select person_id,'linkedin_url','HTTPS://www.linkedin.com/in/export-'||slot||'/?source=synthetic','linkedin.com/in/export-'||slot,now(),now() from exp_candidates where slot<>54;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,linkedin_only_at)
 select membership_id,pg_temp.exp_id(42400+case when slot=55 then 2 else 1 end),
 pg_temp.exp_id(42500+case when slot=55 then 2 else 1 end),pg_temp.exp_id(42600+case when slot=55 then 2 else 1 end),candidacy_id,
 pg_temp.exp_id(42100+case when slot=55 then 2 else 1 end),person_id,'linkedin_only',now(),now() from exp_candidates;
create function pg_temp.exp_scope(kind text,n integer default null) returns jsonb language sql immutable as $f$
 select case kind when 'member' then jsonb_build_object('kind',kind,'membershipId',pg_temp.exp_id(44000+n))
 when 'batch' then jsonb_build_object('kind',kind,'batchId',pg_temp.exp_id(42600+n)) else jsonb_build_object('kind',kind) end;
$f$;
create function pg_temp.exp_path(n integer) returns text language sql immutable as $f$
 select pg_temp.exp_id(42021)::text||'/'||pg_temp.exp_id(42101)::text||'/'||pg_temp.exp_id(n)::text||'/heyreach-v1.csv';
$f$;
create function pg_temp.exp_members(scope_value jsonb) returns jsonb language sql stable as $f$
 select coalesce(jsonb_agg(jsonb_build_object('membershipId',membership_id,'linkedinUrlSnapshot',linkedin_url) order by membership_id),'[]')
 from private.heyreach_export_population(pg_temp.exp_id(42401),scope_value) where linkedin_url is not null;
$f$;
create function pg_temp.exp_commit(scope_value jsonb,key_value integer,artifact integer,member_values jsonb)
 returns table(outcome text,receipt_json jsonb) language sql volatile as $f$
 select * from private.create_heyreach_export(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),scope_value,member_values,
 pg_temp.exp_id(artifact),pg_temp.exp_path(artifact),repeat('c',64),100,pg_temp.exp_id(key_value),pg_temp.exp_id(42999));
$f$;
grant execute on function pg_temp.exp_commit(jsonb,integer,integer,jsonb),pg_temp.exp_id(integer),pg_temp.exp_scope(text,integer),pg_temp.exp_path(integer) to provena_web;
grant execute on function pg_temp.exp_id(integer),pg_temp.exp_path(integer) to authenticated;

-- Canonical hash is fixed across format/Role/scope, independent of current rows.
select is(private.heyreach_export_request_hash(pg_temp.exp_id(42101),' { "kind": "campaign" } '),
 encode(extensions.digest('{"formatVersion":1,"roleId":"00000000-0000-4000-8000-000000042101","scope":{"kind":"campaign"}}','sha256'),'hex'),'campaign hash matches exact application canonical document');
select is(private.heyreach_export_request_hash(pg_temp.exp_id(42101),pg_temp.exp_scope('member',1)),
 encode(extensions.digest('{"formatVersion":1,"roleId":"00000000-0000-4000-8000-000000042101","scope":{"kind":"member","membershipId":"00000000-0000-4000-8000-000000044001"}}','sha256'),'hex'),'member hash matches exact application canonical document');
select is(private.heyreach_export_scope(value),null::jsonb,'malformed closed scope is rejected: '||value::text)
 from (values('null'::jsonb),('[]'::jsonb),('{"kind":"campaign","extra":1}'::jsonb),('{"kind":["campaign"]}'::jsonb),('{"kind":"member","membershipId":"bad"}'::jsonb)) s(value);
select is((select outcome from private.load_heyreach_export_replay(pg_temp.exp_id(42011),pg_temp.exp_id(42002),pg_temp.exp_id(42101),pg_temp.exp_scope('campaign'),pg_temp.exp_id(45001))),'actor_forbidden','forged active pair refuses replay');
select is((select outcome from private.load_heyreach_export_candidates(pg_temp.exp_id(42012),pg_temp.exp_id(42002),pg_temp.exp_id(42101),pg_temp.exp_scope('campaign'))),'actor_forbidden','revoked Member cannot snapshot');
select is((select outcome from private.load_heyreach_export_candidates(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),pg_temp.exp_scope('batch',2))),'invalid_request','foreign batch is refused');
select is((select outcome from private.load_heyreach_export_candidates(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),pg_temp.exp_scope('member',55))),'invalid_request','foreign membership is refused');
select is((select jsonb_array_length(snapshot_json->'candidates') from private.load_heyreach_export_candidates(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),pg_temp.exp_scope('campaign'))),54,'snapshot contains every eligible Role member including named missing URL');
select is((select snapshot_json->'candidates'->53 from private.load_heyreach_export_candidates(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),pg_temp.exp_scope('campaign'))),jsonb_build_object('kind','skipped','membershipId',pg_temp.exp_id(44054),'fullName','Synthetic 054','reason','no_linkedin_url'),'missing URL is an exact named skip');
select is((select outcome from pg_temp.exp_commit(pg_temp.exp_scope('member',54),45001,46001,'[]')),'invalid_request','empty caller selection cannot create an artifact');
-- Slot 54 is the only member without a URL, so a well-formed selection still
-- renders an empty population: SQL must refuse the whole export rather than
-- commit an artifact with no rows. The application returns without uploading.
select is((select outcome from pg_temp.exp_commit(pg_temp.exp_scope('member',54),45004,46004,
 jsonb_build_array(jsonb_build_object('membershipId',pg_temp.exp_id(44054),'linkedinUrlSnapshot','https://www.linkedin.com/in/export-54')))),'nothing_to_export','an all-skipped scope commits nothing');
select is((select outcome from pg_temp.exp_commit(pg_temp.exp_scope('campaign'),45001,46001,value)),'invalid_request','malformed member boundary refuses without exception: '||value::text)
 from (values('null'::jsonb),('{}'::jsonb),('[null]'::jsonb),('[1]'::jsonb),('[[]]'::jsonb),('[{}]'::jsonb)) s(value);
select is((select outcome from pg_temp.exp_commit(pg_temp.exp_scope('campaign'),45001,46001,pg_temp.exp_members(pg_temp.exp_scope('member',1)))),'stale_selection','a subset cannot commit the full campaign scope');
select is((select outcome from pg_temp.exp_commit(pg_temp.exp_scope('member',1),45001,46001,
 jsonb_build_array(jsonb_build_object('membershipId',pg_temp.exp_id(44001),'linkedinUrlSnapshot','https://www.linkedin.com/in/changed')))),'stale_selection','normalized URL must equal the locked snapshot');
select is((select count(*)::integer from app.exports where role_id=pg_temp.exp_id(42101)),0,'refusals create no export');
select is((select count(*)::integer from app.file_artifacts where bucket='heyreach-exports' and role_id=pg_temp.exp_id(42101)),0,'refusals create no artifact metadata');

select pg_temp.exp_members(pg_temp.exp_scope('member',1)) as first_members \gset
set local role provena_web;
select outcome,receipt_json->>'exportId' as original_export from pg_temp.exp_commit(pg_temp.exp_scope('member',1),45001,46001,:'first_members'::jsonb) \gset
set local role provena_migrator;
select is(:'outcome'::text,'created','actual web role commits an exact one-member export');
select is((select count(*)::integer from app.export_rows where export_id=:'original_export'::uuid),1,'one selected row has immutable lineage');
select is((select linkedin_url_snapshot from app.export_rows where export_id=:'original_export'::uuid),'https://www.linkedin.com/in/export-1','normalized original URL persists');
select is((select request_hash from app.exports where id=:'original_export'::uuid),private.heyreach_export_request_hash(pg_temp.exp_id(42101),pg_temp.exp_scope('member',1)),'SQL derives the request hash');
select is((select count(*)::integer from app.audit_events where action='campaign.members_exported' and resource_id=:'original_export'::uuid),1,'one redacted export audit');
select is((select count(*)::integer from app.outbox_events where aggregate_id=:'original_export'::uuid),0,'export creates no provider outbox');
select ok(not exists(select 1 from app.candidacies where id in(select candidacy_id from exp_candidates) and current_pipeline_state<>'surfaced'),'export never mutates candidate pipeline state');
select is((select outcome from pg_temp.exp_commit(pg_temp.exp_scope('member',1),45001,46002,'[]')),'replayed','same-key replay precedes malformed current selection');
select is((select receipt_json->'artifact'->>'artifactId' from pg_temp.exp_commit(pg_temp.exp_scope('member',1),45001,46002,'[]')),pg_temp.exp_id(46001)::text,'replay retains original artifact rather than the new upload identity');
select is((select outcome from pg_temp.exp_commit(pg_temp.exp_scope('campaign'),45001,46003,pg_temp.exp_members(pg_temp.exp_scope('campaign')))),'idempotency_conflict','same key different scope conflicts');
select outcome,receipt_json->>'exportId' as second_export from pg_temp.exp_commit(pg_temp.exp_scope('member',1),45002,46002,pg_temp.exp_members(pg_temp.exp_scope('member',1))) \gset
select is(:'outcome'::text,'created','explicit single-member re-export is allowed');
select is((select created_at from app.exports where id=:'original_export'::uuid),(select created_at from app.exports where id=:'second_export'::uuid),'repeat exports share a transaction timestamp so the stable-ID tie-break is exercised');
select is((select count(*)::integer from private.load_campaign_members(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),0,50) where row_json is not null),50,'repeat exports never duplicate a Members page row');
select ok(not exists(select 1 from private.load_campaign_members(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),0,50) where row_json->>'membershipId'=pg_temp.exp_id(44001)::text),'exported alphabetic-first member ranks after all awaiting members before pagination');
select is((select count(*)::integer from private.load_campaign_members(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),50,50) where row_json->>'membershipId'=pg_temp.exp_id(44001)::text and row_json->'exportedAt'<>'null'::jsonb),1,'later page has one factual exported timestamp');
-- M6 added the timestamp and PS27 binds it to the exact export identity. Assert
-- both halves: nobody unexported gains lineage, and a repeat export selects one
-- immutable row deterministically rather than combining independent maxima.
select is((select count(*)::integer from private.load_campaign_members(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),0,50) where row_json is not null and (row_json->'exportedAt'<>'null'::jsonb or row_json->'exportId'<>'null'::jsonb)),0,'no member awaiting export reports export time or artifact lineage');
select is((select (row_json->>'exportedAt')::timestamptz from private.load_campaign_members(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),50,50) where row_json->>'membershipId'=pg_temp.exp_id(44001)::text),
 (select export.created_at from app.exports as export join app.export_rows as row on row.export_id=export.id where row.campaign_membership_id=pg_temp.exp_id(44001) order by export.created_at desc,export.id desc limit 1),
 'the exported member reports the timestamp from its deterministic latest export');
select is((select row_json->>'exportId' from private.load_campaign_members(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),50,50) where row_json->>'membershipId'=pg_temp.exp_id(44001)::text),
 (case when :'original_export'::uuid > :'second_export'::uuid then :'original_export' else :'second_export' end)::text,
 'the exported member reports the exact export selected by created time and stable ID');
select is((select summary_json->>'totalMembers' from private.load_campaign_members(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),100,50) where summary_json is not null),'54','empty page still carries whole Role totals');
select is((select count(*)::integer from private.heyreach_export_population(pg_temp.exp_id(42401),pg_temp.exp_scope('campaign'))),53,'automatic campaign scope excludes previously exported member once');
select is((select count(*)::integer from private.heyreach_export_population(pg_temp.exp_id(42401),pg_temp.exp_scope('batch',1))),53,'automatic batch scope excludes prior exports too');
select is((select (summary_json->>'unexportedLinkedinOnlyCount')::integer from private.load_campaign_members(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),100,50) where summary_json is not null),53,'repeat exports and replay count one exported membership once on an empty page');

update app.campaign_memberships set status='blocked',blocked_reason='email_bounced',selected_contact_method_id=null where id=pg_temp.exp_id(44002);
select is((select (summary_json->>'unexportedLinkedinOnlyCount')::integer from private.load_campaign_members(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),0,50) where summary_json is not null),52,'moving one membership to bounced removes it from the current LinkedIn-only count');
select is((select count(*)::integer from private.heyreach_export_population(pg_temp.exp_id(42401),pg_temp.exp_scope('member',2))),1,'named bounced member is manually exportable');
select is((select count(*)::integer from private.heyreach_export_population(pg_temp.exp_id(42401),pg_temp.exp_scope('campaign')) where membership_id=pg_temp.exp_id(44002)),0,'bounced member never enters automatic campaign export');
select is((select outcome from pg_temp.exp_commit(pg_temp.exp_scope('member',2),45003,46003,pg_temp.exp_members(pg_temp.exp_scope('member',2)))),'created','explicit bounced export succeeds without changing membership stop');
select is((select blocked_reason from app.campaign_memberships where id=pg_temp.exp_id(44002)),'email_bounced','bounce stop remains');
select is((select (summary_json->>'unexportedLinkedinOnlyCount')::integer from private.load_campaign_members(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),50,50) where summary_json is not null),52,'a bounced manual export does not decrement the LinkedIn-only campaign operand');

-- The population resolves suppression against the Role's Company through
-- app.campaigns. A wrong Company would silently match nothing and quietly
-- export a suppressed person, so measure the population before and after.
select is((select count(*)::integer from private.heyreach_export_population(pg_temp.exp_id(42401),pg_temp.exp_scope('campaign'))),52,'campaign population before any suppression');
select is((select outcome from private.apply_company_suppression(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42021),'Synthetic Suppressed Person','manual','manual',
 '[{"kind":"linkedin_url","rawValue":"linkedin.com/in/export-3","normalizedValue":"linkedin.com/in/export-3"}]'::jsonb,now(),pg_temp.exp_id(45990))),'created','an active Company suppression is recorded');
select is((select count(*)::integer from private.heyreach_export_population(pg_temp.exp_id(42401),pg_temp.exp_scope('campaign'))),51,'a suppressed person leaves the automatic campaign population');
select is((select count(*)::integer from private.heyreach_export_population(pg_temp.exp_id(42401),pg_temp.exp_scope('member',3))),0,'suppression also empties that person''s explicit one-member scope');
select is((select count(*)::integer from private.heyreach_export_population(pg_temp.exp_id(42402),pg_temp.exp_scope('campaign')) where person_id=pg_temp.exp_id(43055)),1,'the other Company keeps its own unsuppressed population');
select is((select outcome from private.load_heyreach_export_replay(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),pg_temp.exp_scope('member',1),pg_temp.exp_id(45001))),'replayed','a committed export still replays after later suppression');

-- Immutability covers both OLD purpose and an attempted conversion into it.
select throws_ok(format('update app.exports set request_hash=%L where id=%L',repeat('d',64),:'original_export'),'55000',null,'export update is refused');
select throws_ok(format('delete from app.exports where id=%L',:'original_export'),'55000',null,'export deletion is refused');
select throws_ok(format('update app.export_rows set linkedin_url_snapshot=%L where export_id=%L','https://www.linkedin.com/in/changed',:'original_export'),'55000',null,'row URL snapshot is immutable');
select throws_ok(format('delete from app.export_rows where export_id=%L',:'original_export'),'55000',null,'row deletion is refused');
select throws_ok(format('update app.file_artifacts set purpose=%L where id=%L','unrelated',pg_temp.exp_id(46001)),'55000',null,'OLD HeyReach purpose cannot escape its guard');
select throws_ok(format('delete from app.file_artifacts where id=%L',pg_temp.exp_id(46001)),'55000',null,'original artifact cannot be deleted');
insert into app.file_artifacts(id,bucket,object_path,purpose,company_id,role_id,original_filename,media_type,size_bytes,sha256,retention_class,uploaded_by_member_id)
 values(pg_temp.exp_id(46099),'other-uncreated-bucket','synthetic','unrelated',pg_temp.exp_id(42021),pg_temp.exp_id(42101),'synthetic','text/plain',1,repeat('a',64),'engagement',pg_temp.exp_id(42011));
select throws_ok(format('update app.file_artifacts set purpose=%L where id=%L','heyreach_export',pg_temp.exp_id(46099)),'55000',null,'other purpose cannot be converted into HeyReach');
select lives_ok(format('update app.file_artifacts set original_filename=%L where id=%L','other-name',pg_temp.exp_id(46099)),'unrelated artifact updates remain governed by their existing workflow');
select lives_ok(format('delete from app.file_artifacts where id=%L',pg_temp.exp_id(46099)),'unrelated artifact deletion remains unchanged');

-- Storage enforcement is proven through the bucket policies themselves, under a
-- real authenticated JWT subject. Calling the helper directly proves nothing:
-- authenticated holds EXECUTE on it but no usage on schema private, so the two
-- policies are its only reachable callers and each supplies auth.uid() itself.
-- The original's bytes land before its metadata commit, as the adapter uploads.
reset role;
insert into storage.objects(bucket_id,name) values('heyreach-exports',pg_temp.exp_path(46001));
set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.exp_id(42001)::text,true);
select throws_ok(format('select private.authorize_heyreach_export_object(%L,%L,%L)',pg_temp.exp_id(42001),pg_temp.exp_path(46001),'select'),
 '42501','permission denied for schema private','the helper is unreachable outside the bucket policies');
select lives_ok(format('insert into storage.objects(bucket_id,name) values(%L,%L)','heyreach-exports',pg_temp.exp_path(46050)),
 'an active pair uploads a fresh path before the metadata commit');
select throws_ok(format('insert into storage.objects(bucket_id,name) values(%L,%L)','heyreach-exports',value),
 '42501','new row violates row-level security policy for table "objects"',description)
 from (values(pg_temp.exp_path(46001),'a committed path is not an insert target'),
  ('../escape','a traversal-shaped path is refused'),
  (replace(pg_temp.exp_path(46052),pg_temp.exp_id(42021)::text,pg_temp.exp_id(42022)::text),'a cross-Company path is refused'),
  (replace(pg_temp.exp_path(46052),'heyreach-v1.csv','other.csv'),'a wrong basename is refused')) s(value,description);
select is((select count(*)::integer from storage.objects where bucket_id='heyreach-exports' and name=pg_temp.exp_path(46001)),1,'the committed original object is readable');
select is((select count(*)::integer from storage.objects where bucket_id='heyreach-exports' and name=pg_temp.exp_path(46050)),0,'an unreferenced upload is not readable');
with overwritten as (update storage.objects set metadata=metadata where bucket_id='heyreach-exports' returning 1)
 select is((select count(*)::integer from overwritten),0,'an authenticated overwrite matches no object');
-- Storage's protect_delete is a statement-level BEFORE DELETE trigger, so it
-- raises before RLS narrows the statement to zero rows: deletion is refused by
-- message, not by an empty result as the absent UPDATE policy is above.
select throws_ok('delete from storage.objects where bucket_id=''heyreach-exports''','42501',
 'Direct deletion from storage tables is not allowed. Use the Storage API instead.','authenticated deletion is refused');
select set_config('request.jwt.claim.sub',pg_temp.exp_id(42002)::text,true);
select throws_ok(format('insert into storage.objects(bucket_id,name) values(%L,%L)','heyreach-exports',pg_temp.exp_path(46051)),
 '42501','new row violates row-level security policy for table "objects"','a revoked Member with an unexpired JWT cannot upload');
select is((select count(*)::integer from storage.objects where bucket_id='heyreach-exports' and name=pg_temp.exp_path(46001)),0,'a revoked Member reads no committed object');
select set_config('request.jwt.claim.sub',pg_temp.exp_id(42001)::text,true);
set local role provena_migrator;
select is((select outcome from private.load_heyreach_export_download(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42102),:'original_export'::uuid)),'not_found','cross-Role export lookup is content free');
select is((select descriptor_json->'artifact'->>'objectPath' from private.load_heyreach_export_download(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),:'original_export'::uuid)),pg_temp.exp_path(46001),'download descriptor identifies the original committed artifact');
update app.roles set status='archived',archived_at=now() where id=pg_temp.exp_id(42101);
select is((select outcome from private.load_heyreach_export_replay(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),pg_temp.exp_scope('member',1),pg_temp.exp_id(45001))),'replayed','archive does not weaken original replay');
select is((select outcome from private.load_heyreach_export_download(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),:'original_export'::uuid)),'loaded','archived original bytes remain downloadable');
select is((select count(*)::integer from private.load_heyreach_exports(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101)) where row_json is not null),3,'archived history retains every immutable export');
select is((select outcome from private.load_heyreach_export_candidates(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),pg_temp.exp_scope('campaign'))),'role_not_found','archive blocks a fresh snapshot');
set local role authenticated;
select is((select count(*)::integer from storage.objects where bucket_id='heyreach-exports' and name=pg_temp.exp_path(46001)),1,'archive keeps committed bytes readable');
select throws_ok(format('insert into storage.objects(bucket_id,name) values(%L,%L)','heyreach-exports',pg_temp.exp_path(46053)),
 '42501','new row violates row-level security policy for table "objects"','archive blocks a new upload');
set local role provena_migrator;
select * from finish();
rollback;
