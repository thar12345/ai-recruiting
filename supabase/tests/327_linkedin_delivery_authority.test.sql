begin;
select no_plan();
select ok(exists(select 1 from app.schema_revisions where revision='20261127081500' and minimum_runtime_revision='20261127081500' and release_sha is null),
  'LinkedIn delivery authority revision raises the runtime floor to itself');
grant provena_web,provena_worker,provena_release_operator to postgres with inherit false,set true;
create function pg_temp.lid(n integer) returns uuid language sql immutable as $function$
select ('32700000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$function$;
-- Operator doors run under provena_release_operator, which has no access to the
-- pgTAP extension schema, so only the door call switches role; every
-- assertion runs as the session owner.
create function pg_temp.as_operator(p_statement text) returns jsonb language plpgsql as $f$
declare result_value jsonb;
begin
  execute 'set local role provena_release_operator';
  execute p_statement into result_value;
  execute 'reset role';
  return result_value;
end
$f$;
create temporary table results(name text primary key,result jsonb);
grant select,insert on results to provena_migrator,provena_release_operator,provena_worker;
create function pg_temp.r(p_name text) returns jsonb language sql stable as $f$ select result from results where name=p_name; $f$;
grant execute on function pg_temp.lid(integer),pg_temp.r(text) to provena_migrator,provena_release_operator,provena_worker;

-- Structure, RLS and grants.
select has_table('app',t,'table app.'||t||' exists') from pg_catalog.unnest(array['linkedin_delivery_capability_evidence','linkedin_delivery_authorizations',
  'linkedin_delivery_authorization_revocations','linkedin_delivery_policy','linkedin_sender_action_budgets','linkedin_action_admissions','linkedin_action_refunds',
  'linkedin_delivery_effect_admissions','linkedin_provider_gates','linkedin_role_delivery_cursors']) t;
select ok((select bool_and(class.relrowsecurity) from pg_catalog.pg_class class join pg_catalog.pg_namespace namespace on namespace.oid=class.relnamespace
  where namespace.nspname='app' and class.relname in ('linkedin_delivery_capability_evidence','linkedin_delivery_authorizations','linkedin_delivery_authorization_revocations',
    'linkedin_delivery_policy','linkedin_sender_action_budgets','linkedin_action_admissions','linkedin_action_refunds','linkedin_delivery_effect_admissions','linkedin_provider_gates','linkedin_role_delivery_cursors')),
  'every authority and capacity table has row-level security');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_policies where schemaname='app' and policyname='backup_select' and tablename in ('linkedin_delivery_capability_evidence',
  'linkedin_delivery_authorizations','linkedin_delivery_authorization_revocations','linkedin_delivery_policy','linkedin_sender_action_budgets','linkedin_action_admissions','linkedin_action_refunds',
  'linkedin_delivery_effect_admissions','linkedin_provider_gates','linkedin_role_delivery_cursors')),10,'each table has only the backup read policy');
select ok(not pg_catalog.has_table_privilege(role_name,'app.linkedin_delivery_authorizations','SELECT'),role_name||' cannot read grants directly')
from pg_catalog.unnest(array['provena_web','provena_worker','provena_release_operator','authenticated','anon']) role_name;
select ok((select bool_and(pg_catalog.has_function_privilege('provena_release_operator',signature,'EXECUTE') and not pg_catalog.has_function_privilege('provena_worker',signature,'EXECUTE')
    and not pg_catalog.has_function_privilege('provena_web',signature,'EXECUTE') and not pg_catalog.has_function_privilege('authenticated',signature,'EXECUTE'))
  from pg_catalog.unnest(array['private.record_linkedin_delivery_capability_evidence(uuid,text,text,text,text[],timestamptz,uuid,uuid,uuid)',
    'private.authorize_linkedin_delivery(text,uuid,uuid,uuid[],text[],uuid[],timestamptz,timestamptz,text,uuid,uuid,uuid)',
    'private.revoke_linkedin_delivery_authorization(uuid,text,uuid,uuid,uuid)','private.load_linkedin_delivery_authority(uuid,uuid)']) signature),
  'operator doors belong to the release operator only');
select ok((select bool_and(not pg_catalog.has_function_privilege('provena_worker',signature,'EXECUTE') and not pg_catalog.has_function_privilege('provena_web',signature,'EXECUTE')
    and not pg_catalog.has_function_privilege('provena_release_operator',signature,'EXECUTE'))
  from pg_catalog.unnest(array['private.linkedin_delivery_authority_refusal(uuid,uuid,uuid,text,uuid)','private.linkedin_delivery_authority_is_current(uuid,uuid,uuid,text)',
    'private.linkedin_delivery_credential_matches(uuid,uuid,text)','private.reserve_linkedin_action_budget(uuid,text,text,uuid,uuid)',
    'private.linkedin_positive_effect_is_current(uuid)','private.linkedin_manual_reply_authority_is_current(uuid,uuid)','private.linkedin_next_window_slot(timestamptz)']) signature),
  'authority, credential, budget and clock helpers have no runtime grant');
select ok(pg_catalog.has_function_privilege('provena_worker','private.mark_linkedin_triage_reply_dispatching(uuid,uuid,bigint,text)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web','private.mark_linkedin_triage_reply_dispatching(uuid,uuid,bigint,text)','EXECUTE'),
  'the credential-bound reply mark is worker-only');
select is((select pg_catalog.to_jsonb(policy) from app.linkedin_delivery_policy policy),
  '{"policy_key":"default","time_zone":"America/Toronto","window_start_minute":540,"window_end_minute":1200,"invite_daily_cap":20,"invite_weekly_cap":100,"message_daily_cap":50,"manual_reply_reserve":15,"provider_spacing_seconds":0,"provider_cooldown_seconds":900}'::jsonb,
  'capacity policy is seeded as data with the provisional caps');

-- Fixture: one Company, two senders, one Role, one active Member.
insert into auth.users(id) values(pg_temp.lid(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.lid(11),pg_temp.lid(1),'linkedin327@example.test','Operator Example');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
(pg_temp.lid(21),'Company A','linkedin327-a','UTC',pg_temp.lid(11)),(pg_temp.lid(22),'Company B','linkedin327-b','UTC',pg_temp.lid(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
(pg_temp.lid(31),pg_temp.lid(21),'Role A','active','UTC',pg_temp.lid(11)),(pg_temp.lid(32),pg_temp.lid(21),'Role B','active','UTC',pg_temp.lid(11)),
(pg_temp.lid(33),pg_temp.lid(22),'Role C','active','UTC',pg_temp.lid(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
values(pg_temp.lid(41),'heyreach','global','global','Synthetic HeyReach','connected','{}','{}',now(),pg_temp.lid(11));
insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status)
values(pg_temp.lid(21),pg_temp.lid(41),'327','ready'),(pg_temp.lid(22),pg_temp.lid(41),'328','ready');
insert into app.linkedin_physical_senders(id,normalized_profile_url) values(pg_temp.lid(51),'https://www.linkedin.com/in/manager-327a/'),(pg_temp.lid(52),'https://www.linkedin.com/in/manager-327b/');
insert into app.linkedin_sender_accounts(id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at)
values(pg_temp.lid(61),pg_temp.lid(21),pg_temp.lid(41),pg_temp.lid(51),'3271','Taylor Example',pg_temp.lid(11),now()),
(pg_temp.lid(62),pg_temp.lid(22),pg_temp.lid(41),pg_temp.lid(52),'3272','Robin Example',pg_temp.lid(11),now());
select ok(private.linkedin_delivery_authority_refusal(pg_temp.lid(51),pg_temp.lid(21),pg_temp.lid(31),'invite_import',null)='authority_missing','no grant means authority_missing');

reset role;
select is(pg_temp.as_operator($op$select private.record_linkedin_delivery_capability_evidence(pg_temp.lid(41),'327',repeat('a',64),repeat('e',64),array['rate_limits','calendar_readback','rate_limits'],now()+interval '30 days',pg_temp.lid(11),pg_temp.lid(701),pg_temp.lid(901))$op$)->>'outcome',
  'invalid_input','duplicate capabilities are refused');
select is(pg_temp.as_operator($op$select private.record_linkedin_delivery_capability_evidence(pg_temp.lid(41),'327',repeat('a',64),repeat('e',64),array['calendar_readback'],now()+interval '91 days',pg_temp.lid(11),pg_temp.lid(701),pg_temp.lid(901))$op$)->>'outcome',
  'refused','evidence longer than 90 days is refused');
select is(pg_temp.as_operator($op$select private.record_linkedin_delivery_capability_evidence(pg_temp.lid(41),'999',repeat('a',64),repeat('e',64),array['calendar_readback'],now()+interval '30 days',pg_temp.lid(11),pg_temp.lid(702),pg_temp.lid(901))$op$)->>'outcome',
  'refused','evidence for an unbound workspace is refused');
insert into results values('partial',pg_temp.as_operator($op$select private.record_linkedin_delivery_capability_evidence(pg_temp.lid(41),'327',repeat('a',64),repeat('e',64),
  array['rate_limits','calendar_readback'],now()+interval '30 days',pg_temp.lid(11),pg_temp.lid(703),pg_temp.lid(901))$op$));
select is(pg_temp.r('partial')->>'outcome','recorded','partial evidence is recorded with sorted capabilities');
set local role provena_migrator;
select is(private.linkedin_delivery_required_capabilities('invite_import'),array['p10','rate_limits','sequence_end_behaviour']::text[],'no kind requires calendar readback or the dispatch point of no return');
reset role;
select is(pg_temp.as_operator($op$select private.authorize_linkedin_delivery('327',pg_temp.lid(51),pg_temp.lid(21),null,array['invite_import'],'{}'::uuid[],now(),now()+interval '10 days',repeat('c',64),pg_temp.lid(11),pg_temp.lid(710),pg_temp.lid(901))$op$)->>'code',
  'capability_unproven','a kind whose facts are unproven cannot be granted');
insert into results values('full',pg_temp.as_operator($op$select private.record_linkedin_delivery_capability_evidence(pg_temp.lid(41),'327',repeat('a',64),repeat('f',64),
  array['acceptance_timestamp','already_connected_readback','calendar_readback','dispatch_point_of_no_return','p10','rate_limits','restart_after_resume','sequence_end_behaviour'],
  now()+interval '60 days',pg_temp.lid(11),pg_temp.lid(704),pg_temp.lid(901))$op$));
select is(pg_temp.as_operator($op$select private.record_linkedin_delivery_capability_evidence(pg_temp.lid(41),'327',repeat('a',64),repeat('f',64),
  array['acceptance_timestamp','already_connected_readback','calendar_readback','dispatch_point_of_no_return','p10','rate_limits','restart_after_resume','sequence_end_behaviour'],
  now()+interval '60 days',pg_temp.lid(11),pg_temp.lid(704),pg_temp.lid(901))$op$)->>'outcome','replayed','evidence replay is idempotent');
select is(pg_temp.as_operator($op$select private.authorize_linkedin_delivery('327',pg_temp.lid(51),pg_temp.lid(21),null,array['invite_import'],'{}'::uuid[],now(),now()+interval '91 days',repeat('c',64),pg_temp.lid(11),pg_temp.lid(711),pg_temp.lid(901))$op$)->>'code',
  'window_invalid','a grant longer than 90 days is refused');
select is(pg_temp.as_operator($op$select private.authorize_linkedin_delivery('327',pg_temp.lid(51),pg_temp.lid(21),null,array['manual_reply'],'{}'::uuid[],now(),now()+interval '10 days',repeat('c',64),pg_temp.lid(11),pg_temp.lid(712),pg_temp.lid(901))$op$)->>'outcome',
  'invalid_input','manual replies require named Members');
select is(pg_temp.as_operator($op$select private.authorize_linkedin_delivery('327',pg_temp.lid(52),pg_temp.lid(21),null,array['invite_import'],'{}'::uuid[],now(),now()+interval '10 days',repeat('c',64),pg_temp.lid(11),pg_temp.lid(713),pg_temp.lid(901))$op$)->>'code',
  'sender_not_in_company','a sender of another Company cannot be granted');
insert into results values('g1',pg_temp.as_operator($op$select private.authorize_linkedin_delivery('327',pg_temp.lid(51),pg_temp.lid(21),array[pg_temp.lid(31)],array['invite_import','manual_reply','message_import'],array[pg_temp.lid(11)],
  now()-interval '1 minute',now()+interval '30 days',repeat('c',64),pg_temp.lid(11),pg_temp.lid(720),pg_temp.lid(901))$op$));
select is(pg_temp.r('g1')->>'outcome','authorized','grant recorded');
select is((pg_temp.r('g1')->>'generation')::integer,1,'first grant is generation one for the workspace');
select is(pg_temp.as_operator($op$select private.authorize_linkedin_delivery('327',pg_temp.lid(51),pg_temp.lid(21),array[pg_temp.lid(31)],array['message_import','invite_import','manual_reply'],array[pg_temp.lid(11)],
  now()-interval '1 minute',now()+interval '30 days',repeat('c',64),pg_temp.lid(11),pg_temp.lid(720),pg_temp.lid(901))$op$)->>'outcome','replayed','grant replay is idempotent');
select is((pg_temp.as_operator($op$select private.load_linkedin_delivery_authority(pg_temp.lid(21),pg_temp.lid(51))$op$)#>>'{authorization,capabilities,restart_after_resume}')::boolean,true,'operator read lists capabilities as booleans');
reset role;

set local role provena_migrator;
select ok(private.linkedin_delivery_authority_is_current(pg_temp.lid(51),pg_temp.lid(21),pg_temp.lid(31),'invite_import'),'the grant covers its Role and kind');
select is(private.linkedin_delivery_authority_refusal(pg_temp.lid(51),pg_temp.lid(21),pg_temp.lid(32),'invite_import',null),'scope_mismatch','an unnamed Role is out of scope');
select is(private.linkedin_delivery_authority_refusal(pg_temp.lid(51),pg_temp.lid(21),pg_temp.lid(31),'invite_start',null),'scope_mismatch','an ungranted kind is out of scope');
select is(private.linkedin_delivery_authority_refusal(pg_temp.lid(51),pg_temp.lid(22),pg_temp.lid(33),'invite_import',null),'authority_missing','another Company has no authority');
select is(private.linkedin_delivery_authority_refusal(pg_temp.lid(51),pg_temp.lid(21),pg_temp.lid(31),'manual_reply',pg_temp.lid(12)),'scope_mismatch','an unnamed Member cannot reply as the hiring manager');
select ok(private.linkedin_delivery_authority_refusal(pg_temp.lid(51),pg_temp.lid(21),pg_temp.lid(31),'manual_reply',pg_temp.lid(11)) is null,'a named Member may reply');
select ok(not private.linkedin_delivery_authority_is_current(pg_temp.lid(51),pg_temp.lid(21),pg_temp.lid(31),'manual_reply'),'the automated check never admits manual replies');
select ok(private.linkedin_delivery_credential_matches(pg_temp.lid(51),pg_temp.lid(21),repeat('a',64)),'the bound key hash matches');
select ok(not private.linkedin_delivery_credential_matches(pg_temp.lid(51),pg_temp.lid(21),repeat('b',64)),'a rotated key lapses authority');
select ok(not private.linkedin_delivery_credential_matches(pg_temp.lid(51),pg_temp.lid(21),'sha256:'||repeat('a',64)),'a prefixed digest never matches');
reset role;

-- A newer grant supersedes; revoking it never resurrects the older one.
reset role;
insert into results values('g2',pg_temp.as_operator($op$select private.authorize_linkedin_delivery('327',pg_temp.lid(51),pg_temp.lid(21),null,array['invite_import','invite_start'],'{}'::uuid[],
  now()-interval '1 minute',now()+interval '20 days',repeat('d',64),pg_temp.lid(11),pg_temp.lid(721),pg_temp.lid(901))$op$));
select is((pg_temp.r('g2')->>'generation')::integer,2,'the next grant is generation two');
reset role;
set local role provena_migrator;
select ok(private.linkedin_delivery_authority_is_current(pg_temp.lid(51),pg_temp.lid(21),pg_temp.lid(32),'invite_start'),'the newer grant covers every Role');
select is(private.linkedin_delivery_authority_refusal(pg_temp.lid(51),pg_temp.lid(21),pg_temp.lid(31),'manual_reply',pg_temp.lid(11)),'scope_mismatch','the newer grant replaced the older scope');
reset role;
reset role;
select is(pg_temp.as_operator($op$select private.revoke_linkedin_delivery_authorization((pg_temp.r('g2')->>'authorizationId')::uuid,'consent_withdrawn',pg_temp.lid(11),pg_temp.lid(730),pg_temp.lid(901))$op$)->>'outcome','revoked','revocation recorded');
select is(pg_temp.as_operator($op$select private.revoke_linkedin_delivery_authorization((pg_temp.r('g2')->>'authorizationId')::uuid,'consent_withdrawn',pg_temp.lid(11),pg_temp.lid(730),pg_temp.lid(901))$op$)->>'outcome','replayed','revocation replay is idempotent');
select is(pg_temp.as_operator($op$select private.revoke_linkedin_delivery_authorization((pg_temp.r('g2')->>'authorizationId')::uuid,'other_reason',pg_temp.lid(11),pg_temp.lid(731),pg_temp.lid(901))$op$)->>'outcome','conflict','a second revocation of one grant conflicts');
reset role;
set local role provena_migrator;
select is(private.linkedin_delivery_authority_refusal(pg_temp.lid(51),pg_temp.lid(21),pg_temp.lid(31),'invite_import',null),'authority_revoked','revocation is terminal');
select is(private.linkedin_delivery_authority_refusal(pg_temp.lid(51),pg_temp.lid(21),pg_temp.lid(31),'manual_reply',pg_temp.lid(11)),'authority_revoked','an older generation never resurrects after the newest is revoked');
select throws_ok($q$update app.linkedin_delivery_authorizations set valid_until=valid_until+interval '1 day'$q$,'55000',null,'grants are append-only');
select throws_ok($q$delete from app.linkedin_delivery_authorization_revocations$q$,'55000',null,'revocations cannot be erased');
reset role;

-- Expiry: an expired grant refuses even though it is the newest.
reset role;
insert into results values('g3',pg_temp.as_operator($op$select private.authorize_linkedin_delivery('327',pg_temp.lid(51),pg_temp.lid(21),null,array['invite_import'],'{}'::uuid[],
  now()-interval '1 minute',now()+interval '1 second',repeat('d',64),pg_temp.lid(11),pg_temp.lid(722),pg_temp.lid(901))$op$));
reset role;
set local role provena_migrator;
select ok(private.linkedin_delivery_authority_refusal(pg_temp.lid(51),pg_temp.lid(21),pg_temp.lid(31),'invite_import',null) is null,'a fresh grant is current');
select pg_catalog.pg_sleep(1.2);
select is(private.linkedin_delivery_authority_refusal(pg_temp.lid(51),pg_temp.lid(21),pg_temp.lid(31),'invite_import',null),'authority_expired','the grant lapses at valid_until on the database clock');
reset role;

-- The retired three-argument reply mark writes nothing.
set local role provena_worker;
select is(private.mark_linkedin_triage_reply_dispatching(pg_temp.lid(990),pg_temp.lid(991),1)->>'outcome','stale','the pre-450 reply mark is always stale');
select is(private.mark_linkedin_triage_reply_dispatching(pg_temp.lid(990),pg_temp.lid(991),1,'sha256:x')->>'outcome','invalid_request','the reply mark refuses a malformed digest');
reset role;

select * from finish();
rollback;
