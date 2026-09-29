-- Synthetic immutable snapshots only; no worker, provider, or product commands.
begin;
select no_plan();
set local role provena_migrator;
create temporary table profile_projection_cases(label text primary key, id uuid not null) on commit drop;
create function pg_temp.profile_case(label text, version integer, profile jsonb) returns uuid
language plpgsql as $fn$
declare person_id uuid := pg_catalog.gen_random_uuid(); snapshot_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.people(id,full_name) values(person_id,'Synthetic Candidate');
  insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,current_title,profile_json,content_checksum,observed_at)
  values(snapshot_id,person_id,version,'Synthetic Candidate','Engineer',profile,'synthetic-'||snapshot_id,pg_catalog.transaction_timestamp());
  insert into profile_projection_cases values(label,snapshot_id);
  return snapshot_id;
end $fn$;
create function pg_temp.profile_text(label text) returns text language sql as $fn$
  select private.triage_profile_snapshot_text(id) from profile_projection_cases where profile_projection_cases.label=$1;
$fn$;
create function pg_temp.profile_hash(content text) returns text language sql as $fn$
  select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(coalesce(content,''),'UTF8'),'sha256'),'hex');
$fn$;
select pg_temp.profile_case('new',3,'{"schemaVersion":3,"location":"Toronto","linkedinUrl":"https://identity.invalid","currentEmployment":[{"employerName":"Synthetic Payments Co","title":"Platform Engineer","startDate":{"precision":"month","value":"2021-03"}}],"pastEmployment":[{"employerName":"Earlier Synthetic Co","title":"Engineer","endDate":{"precision":"year","value":"2020"}}],"schools":[{"name":"Synthetic University","degree":"Computer Science","degreeTruncated":true,"description":"Reported field only","startDate":{"precision":"year","value":"2015"},"endDate":null}],"unrecognized":{"value":"INJECTED"}}');
select is(pg_temp.profile_text('new'), E'Synthetic Candidate\nEngineer\nReported location: Toronto\nReported current employment: Employer: Synthetic Payments Co; Title: Platform Engineer; Start date (month): 2021-03\nReported past employment: Employer: Earlier Synthetic Co; Title: Engineer; End date (year): 2020\nReported education: School: Synthetic University; Degree field (source truncated): Computer Science; Description field: Reported field only; Start date (year): 2015', 'schema3 preserves factual employment and education in stable order');
select unalike(pg_temp.profile_text('new'),'%https%','identity links excluded');
select unalike(pg_temp.profile_text('new'),'%INJECTED%','closed sourced fields exclude recursive arbitrary value leaves');
select unalike(pg_temp.profile_text('new'),'%graduated%','degree field does not invent completion');
select unalike(pg_temp.profile_text('new'),'%years%','no computed tenure');
select pg_temp.profile_case('old',1,'{"summary":{"value":"  Legacy whitespace\n preserved  "},"skills":{"value":["TypeScript","https://legacy.invalid"]}}');
select is(pg_temp.profile_text('old'),(select private.triage_profile_snapshot_text_legacy(id) from profile_projection_cases where label='old'),'schema1 exact original projection retained');
select alike(pg_temp.profile_text('old'),E'%Legacy whitespace\n preserved%','legacy interior whitespace unchanged');
select pg_temp.profile_case('v2',2,'{"schemaVersion":2,"schools":[{"school":"Older University","degree":"Engineering"}]}');
select alike(pg_temp.profile_text('v2'),'%School: Older University; Degree field: Engineering%','schema2 school alias supported');
select pg_temp.profile_case('malformed',3,'{"schemaVersion":3,"location":[],"currentEmployment":{},"pastEmployment":[null,4,[],{"title":"<script>"},{"title":"Safe title","startDate":{"precision":"day","value":"2023-02-30"}}],"schools":[{"degree":"Unanchored qualification"},{"name":"www.link.invalid"},{"name":"Truncated University","nameTruncated":true}]}');
select is(pg_temp.profile_text('malformed'),E'Synthetic Candidate\nEngineer\nReported past employment: Title: Safe title\nReported education: School (source truncated): Truncated University','malformed fields, impossible dates, unnamed education and links refused; truncated school retained');
select pg_temp.profile_case('bounded',3,pg_catalog.jsonb_build_object('schemaVersion',3,'currentEmployment',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('employerName','Employer '||n)) from pg_catalog.generate_series(1,11)n)));
select unalike(pg_temp.profile_text('bounded'),'%Employer 11%','only first ten source entries projected');
select alike(pg_temp.profile_text('bounded'),'%Employer 10%','tenth source entry retained');
select pg_temp.profile_case('large',3,pg_catalog.jsonb_build_object('schemaVersion',3,'schools',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('name','University '||n,'description',pg_catalog.repeat('x',4000))) from pg_catalog.generate_series(1,10)n)));
select is(pg_catalog.length(pg_temp.profile_text('large')),16000,'total model profile source bounded');
select is(private.triage_profile_snapshot_text(pg_catalog.gen_random_uuid()),null::text,'missing snapshot unavailable');
select is(private.triage_profile_snapshot_text_pinned(id,pg_temp.profile_hash(private.triage_profile_snapshot_text_legacy(id))),private.triage_profile_snapshot_text_legacy(id),'pre-migration queued schema3 checksum selects exact legacy input') from profile_projection_cases where label='new';
select is(private.triage_profile_snapshot_text_pinned(id,pg_temp.profile_hash(private.triage_profile_snapshot_text(id))),private.triage_profile_snapshot_text(id),'new request checksum selects sourced projection') from profile_projection_cases where label='new';
select throws_ok(pg_catalog.format('select private.triage_profile_snapshot_text_pinned(%L::uuid,%L)',id,'wrong'),'23514','profile_source_checksum_mismatch','unmatched pinned checksum fails closed') from profile_projection_cases where label='new';
select alike(pg_catalog.pg_get_functiondef('private.claim_message_draft(uuid)'::regprocedure),'%triage_profile_snapshot_text_pinned(source.source_id, source.content_checksum)%','registered claim verifies exact pinned profile rendering');
select ok(not exists(select 1 from pg_catalog.pg_proc p cross join lateral pg_catalog.aclexplode(p.proacl) acl where p.oid in ('private.triage_profile_snapshot_text_legacy(uuid)'::regprocedure,'private.triage_profile_snapshot_text_pinned(uuid,text)'::regprocedure) and acl.grantee=0 and acl.privilege_type='EXECUTE'),'new helpers expose no PUBLIC execution');
select ok(not pg_catalog.has_function_privilege('provena_worker','private.triage_profile_snapshot_text_pinned(uuid,text)','EXECUTE'),'worker cannot bypass claim to read projected profile');
select ok(not pg_catalog.has_function_privilege('provena_web','private.triage_profile_snapshot_text_legacy(uuid)','EXECUTE'),'legacy source helper remains internal');
select ok(prosecdef and provolatile='s' and proconfig=array['search_path=""'], 'projection retains stable security definer and empty search path') from pg_catalog.pg_proc where oid='private.triage_profile_snapshot_text(uuid)'::regprocedure;
select * from finish();
rollback;
