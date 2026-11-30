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
select ok((select relrowsecurity from pg_catalog.pg_class where oid='app.exports'::regclass) and (select relrowsecurity from pg_catalog.pg_class where oid='app.export_rows'::regclass),'retained history keeps RLS');
select ok(pg_catalog.has_table_privilege('provena_backup','app.exports','SELECT') and pg_catalog.has_table_privilege('provena_backup','app.export_rows','SELECT'),'retained history remains in backup scope');
select ok(not pg_catalog.has_function_privilege(runtime.name,'private.'||signature,'EXECUTE'),'retired export door denies '||runtime.name||' '||signature)
from pg_catalog.unnest(array['load_heyreach_export_replay(uuid,uuid,uuid,jsonb,uuid)','load_heyreach_export_candidates(uuid,uuid,uuid,jsonb)','create_heyreach_export(uuid,uuid,uuid,jsonb,jsonb,uuid,text,text,bigint,uuid,uuid)','load_heyreach_export_download(uuid,uuid,uuid,uuid)','load_heyreach_exports(uuid,uuid,uuid)','authorize_heyreach_export_object(uuid,text,text)']) s(signature)
cross join(values('provena_web'),('provena_worker'),('authenticated'),('anon'),('service_role')) runtime(name);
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
insert into app.file_artifacts(id,bucket,object_path,purpose,company_id,role_id,original_filename,media_type,size_bytes,sha256,retention_class,uploaded_by_member_id)
values(pg_temp.exp_id(46001),'heyreach-exports','synthetic-retained.csv','heyreach_export',pg_temp.exp_id(42021),pg_temp.exp_id(42101),'retained.csv','text/csv',100,repeat('c',64),'engagement',pg_temp.exp_id(42011));
insert into app.exports(id,type,company_id,role_id,campaign_id,file_artifact_id,format_version,created_by_member_id,idempotency_key,request_hash)
values(pg_temp.exp_id(45001),'heyreach_candidates',pg_temp.exp_id(42021),pg_temp.exp_id(42101),pg_temp.exp_id(42401),pg_temp.exp_id(46001),1,pg_temp.exp_id(42011),pg_temp.exp_id(45002),repeat('d',64));
insert into app.export_rows(export_id,campaign_id,row_number,candidacy_id,campaign_membership_id,linkedin_url_snapshot)
select pg_temp.exp_id(45001),pg_temp.exp_id(42401),1,candidacy_id,membership_id,'https://www.linkedin.com/in/retained/' from exp_candidates where slot=1;
select is((select count(*)::integer from app.exports where id=pg_temp.exp_id(45001)),1,'historical export record retained');
select throws_ok(format('update app.exports set request_hash=%L where id=%L',repeat('e',64),pg_temp.exp_id(45001)),'55000',null,'retained history remains immutable');
select throws_ok(format('delete from app.export_rows where export_id=%L',pg_temp.exp_id(45001)),'55000',null,'retained row lineage cannot be deleted');
select throws_ok(format('delete from app.file_artifacts where id=%L',pg_temp.exp_id(46001)),'55000',null,'retained shared artifact remains protected');
set local role provena_web;
select throws_ok(format('select * from private.load_heyreach_export_download(%L,%L,%L,%L)',pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),pg_temp.exp_id(45001)),'42501',null,'stale download door cannot read retained bytes');
select throws_ok(format('select * from private.load_heyreach_export_candidates(%L,%L,%L,%L)',pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),'{}'),'42501',null,'stale create preview door unavailable');
select throws_ok($s$select * from private.create_heyreach_export(null::uuid,null::uuid,null::uuid,'{}'::jsonb,'[]'::jsonb,null::uuid,'retired.csv',repeat('a',64),1::bigint,null::uuid,null::uuid)$s$,'42501',null,'stale create or regenerate entry cannot write metadata');
select is((select count(*)::integer from private.load_campaign_members(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),0,100) where row_json is not null),54,'ordinary Members still reads published LinkedIn-only rows');
select ok((select bool_and(row_json->'exportId'='null'::jsonb and row_json->'exportedAt'='null'::jsonb) from private.load_campaign_members(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101),0,100) where row_json is not null),'rolling wire placeholders expose no retained export authority');
reset role;
insert into storage.objects(bucket_id,name) values('heyreach-exports','synthetic-retained.csv');
select set_config('request.jwt.claim.sub',pg_temp.exp_id(42001)::text,true);
set local role authenticated;
select is((select count(*)::integer from storage.objects where bucket_id='heyreach-exports'),0,'authenticated clients cannot read old Storage objects');
select throws_ok($s$insert into storage.objects(bucket_id,name) values('heyreach-exports','new-retired.csv')$s$,'42501',null,'authenticated clients cannot upload a retired CSV');
reset role;
select * from finish();
rollback;
