begin;
select no_plan();
grant provena_web to postgres with inherit false, set true;
create function pg_temp.exp_id(n integer) returns uuid language sql immutable as $f$
 select ('00000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$f$;
insert into auth.users(id) values(pg_temp.exp_id(42001)),(pg_temp.exp_id(42002));
set local role provena_migrator;
select ok(exists(select 1 from app.schema_revisions where revision='20261019162524' and minimum_runtime_revision='20261019032012'),'name repair retains the serving runtime floor');
select ok(pg_catalog.has_function_privilege('provena_web','private.load_role_unusable_recipient_name_count(uuid,uuid,uuid)','EXECUTE'),'web reads the name blocker count');
select ok(not pg_catalog.has_function_privilege(r,'private.load_role_unusable_recipient_name_count(uuid,uuid,uuid)','EXECUTE'),'name blocker read is unavailable to '||r)
from unnest(array['anon','authenticated','service_role','provena_worker','provena_backup']) r;
select ok(not pg_catalog.has_function_privilege('provena_web','private.resolve_candidate_names(text,text,text)','EXECUTE'),'name derivation stays internal');
select is((select row_to_json(n)::jsonb from private.resolve_candidate_names(full_name,first_name,last_name) n),expected,'name fallback: '||label)
from (values
 ('multi-part','  María   de la Cruz  ',null,null,'{"first_name":"María","last_name":"de la Cruz"}'::jsonb),
 ('mononym','Prince',null,null,'{"first_name":"Prince","last_name":null}'::jsonb),
 ('blank parts','Synthetic Candidate',E'\t',E'\n','{"first_name":"Synthetic","last_name":"Candidate"}'::jsonb),
 ('missing',null,null,null,'{"first_name":null,"last_name":null}'::jsonb),
 ('preserve','Different Name','Synthetic','Person','{"first_name":"Synthetic","last_name":"Person"}'::jsonb),
 ('structured whitespace','Mary Jane Smith',E'Mary\tJane',null,jsonb_build_object('first_name',E'Mary\tJane','last_name','Smith')),
 ('partial','Mary Jane Smith','Mary Jane',null,'{"first_name":"Mary Jane","last_name":"Smith"}'::jsonb),
 ('surname','María de la Cruz',null,'de la Cruz','{"first_name":"María","last_name":"de la Cruz"}'::jsonb),
 ('mismatch','Different Name','Synthetic',null,'{"first_name":"Synthetic","last_name":null}'::jsonb),
 ('unsafe','<script>Name',null,null,'{"first_name":null,"last_name":null}'::jsonb),
 ('placeholder','{first_name}',null,null,'{"first_name":null,"last_name":null}'::jsonb),
 ('remaining words','Synthetic 123',null,null,'{"first_name":"Synthetic","last_name":"123"}'::jsonb)
) v(label,full_name,first_name,last_name,expected);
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
insert into exp_candidates select n,pg_temp.exp_id(43000+n),null,pg_temp.exp_id(44000+n) from generate_series(1,3) s(n);
insert into app.people(id,full_name,first_name,last_name,current_company_name,current_title,country_code)
 select person_id,case slot when 1 then 'Synthetic Alpha' when 2 then 'María de la Cruz' else 'Prince' end,null,null,'Example, Inc.','Engineer','CA' from exp_candidates;
update exp_candidates as fixture set candidacy_id=opened.candidacy_id from (
 select fixture.slot,result.candidacy_id from exp_candidates fixture cross join lateral private.open_candidacy(
  pg_temp.exp_id(42101),fixture.person_id,'system',null,null,null,null,'export_fixture',null,now(),null,null) result
) opened where fixture.slot=opened.slot;
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,first_seen_at,last_seen_at)
 select person_id,'linkedin_url','HTTPS://www.linkedin.com/in/export-'||slot||'/?source=synthetic','linkedin.com/in/export-'||slot,now(),now() from exp_candidates;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,linkedin_only_at)
 select membership_id,pg_temp.exp_id(42401),
 pg_temp.exp_id(42501),pg_temp.exp_id(42601),candidacy_id,
 pg_temp.exp_id(42101),person_id,'linkedin_only',now(),now() from exp_candidates;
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


select is((select first_name from app.people where id=pg_temp.exp_id(43001)),'Synthetic','full-name-only insertion populates first name');
select is((select last_name from app.people where id=pg_temp.exp_id(43002)),'de la Cruz','multi-part surnames remain intact');
select is((select last_name from app.people where id=pg_temp.exp_id(43003)),null::text,'mononyms do not invent a surname');
select is(private.normalize_sending_recipient_first_name((select first_name from app.people where id=pg_temp.exp_id(43003))),'Prince','mononyms pass the release name guard');
select is((select first_name||'|'||last_name from private.heyreach_export_population(pg_temp.exp_id(42401),pg_temp.exp_scope('member',2))),'María|de la Cruz','CSV population consumes canonical repaired name parts');
select outcome,receipt_json->>'exportId' as original_export from pg_temp.exp_commit(pg_temp.exp_scope('campaign'),45001,46001,pg_temp.exp_members(pg_temp.exp_scope('campaign'))) \gset
select is(:'outcome'::text,'created','initial full scope is committed');
select is((select count(*)::integer from private.heyreach_export_population(pg_temp.exp_id(42401),pg_temp.exp_scope('campaign'))),0,'automatic export still excludes previously exported candidates');
select jsonb_build_object('kind','export','exportId',:'original_export') as regenerate_scope \gset
select is(private.heyreach_export_request_hash(pg_temp.exp_id(42101),:'regenerate_scope'),encode(extensions.digest('{"formatVersion":1,"roleId":"00000000-0000-4000-8000-000000042101","scope":{"exportId":"'||:'original_export'||'","kind":"export"}}','sha256'),'hex'),'regeneration hash matches the application canonical document');
update app.people set first_name='Corrected',last_name='Alpha' where id=pg_temp.exp_id(43001);
select is((select first_name from private.heyreach_export_population(pg_temp.exp_id(42401),:'regenerate_scope') where person_id=pg_temp.exp_id(43001)),'Corrected','regeneration reads current corrected names');
select is((select count(*)::integer from private.heyreach_export_population(pg_temp.exp_id(42402),:'regenerate_scope')),0,'a foreign campaign cannot reuse prior export scope');
select pg_temp.exp_members(:'regenerate_scope') as regenerate_members \gset
set local role provena_web;
select outcome,receipt_json->>'exportId' as regenerated_export from pg_temp.exp_commit(:'regenerate_scope',45002,46002,:'regenerate_members') \gset
set local role provena_migrator;
select is(:'outcome'::text,'created','runtime web regenerates an exact prior scope');
select isnt(:'regenerated_export'::text,:'original_export'::text,'regeneration creates a separate immutable artifact');
select is((select count(*)::integer from app.export_rows where export_id=:'original_export'),3,'original export lineage is preserved');
select is((select count(*)::integer from app.export_rows where export_id=:'regenerated_export'),3,'regenerated export retains all three eligible members');
select is((select outcome from pg_temp.exp_commit(:'regenerate_scope',45002,46003,'[]')),'replayed','retry returns the same regenerated artifact');
insert into app.contact_methods(id,person_id,kind,classification,value,normalized_value,verification_status,verified_at,first_seen_at,last_seen_at)
values(pg_temp.exp_id(47001),pg_temp.exp_id(43001),'email','personal','candidate@example.test','candidate@example.test','verified',now(),now(),now());
update app.campaign_memberships set status='email_eligible',linkedin_only_at=null,selected_contact_method_id=pg_temp.exp_id(47001) where id=pg_temp.exp_id(44001);
select is((select count(*)::integer from private.heyreach_export_population(pg_temp.exp_id(42401),:'regenerate_scope')),2,'regeneration excludes candidates no longer LinkedIn-only');
update app.people set full_name='...',first_name=null,last_name=null where id=pg_temp.exp_id(43001);
set local role provena_web;
select is(private.load_role_unusable_recipient_name_count(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101)),1,'name blockers are visible before launch');
select is(private.load_role_unusable_recipient_name_count(pg_temp.exp_id(42011),pg_temp.exp_id(42002),pg_temp.exp_id(42101)),null::integer,'forged actor pair cannot read name blockers');
select ok((select 'published_members'=any(unmet_gates) from private.launch_campaign(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42401),0,pg_temp.exp_id(49001))),'direct launch cannot bypass the name blocker');
set local role provena_migrator;
update app.people set full_name='Corrected Alpha' where id=pg_temp.exp_id(43001);
select is(private.load_role_unusable_recipient_name_count(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42101)),0,'correcting a full name clears the blocker');
select ok((select not ('published_members'=any(unmet_gates)) from private.launch_campaign(pg_temp.exp_id(42011),pg_temp.exp_id(42001),pg_temp.exp_id(42401),0,pg_temp.exp_id(49002))),'corrected name passes the member launch gate');
select is((select count(*)::integer from app.outbox_events where aggregate_id=pg_temp.exp_id(42401)),0,'other launch gates still prevent any sending intent');
select * from finish();
rollback;
