-- PRO-185 receptivity signal policy v2: the profile-updated weight is retired,
-- v1 stays intact and retired, exactly one policy is active and both rows are
-- immutable. Synthetic values only; no provider or network operation.
begin;

select no_plan();

set local role provena_migrator;

select ok(exists(select 1 from app.schema_revisions
  where revision='20260912163200' and minimum_runtime_revision='20260908022000'),
  'signal policy v2 preserves the additive runtime floor');

-- The active row equals the domain constant candidateSignalPolicyV2.
select ok((select activated_at is not null and retired_at is null
    and version_number=2 and schema_version=1
    and policy_checksum='72732dd96eee5c27c4fe0c98f2165969bcc185c6ecc9e4bcde6a0975572a8502'
    and private.strategy_sha256(private.strategy_canonical_json(policy_json))=policy_checksum
    and policy_json#>>'{weights,profile_updated_within_30d}'='0'
  from app.candidate_signal_policies where id='candidate-signals-2026-09-12-v2'),
  'v2 is active with the shared checksum and a zero profile-updated weight');
select is(
  (select pg_catalog.jsonb_set(policy_json,'{weights,profile_updated_within_30d}','0'::jsonb)
    from app.candidate_signal_policies where id='candidate-signals-2026-09-11-v1'),
  (select policy_json from app.candidate_signal_policies where id='candidate-signals-2026-09-12-v2'),
  'v2 differs from v1 only in the retired weight');
select ok((select activated_at is not null and retired_at is not null
    and retired_at>=activated_at
    and policy_checksum='1d4ead807284324b2383855d8f97b0934cdfd0535e9c69c9dd5f0461d2b4025b'
    and private.strategy_sha256(private.strategy_canonical_json(policy_json))=policy_checksum
    and policy_json#>>'{weights,profile_updated_within_30d}'='5'
  from app.candidate_signal_policies where id='candidate-signals-2026-09-11-v1'),
  'v1 is retired with its reviewed content and checksum intact');
select is((select pg_catalog.count(*)::integer from app.candidate_signal_policies
  where activated_at is not null and retired_at is null),1,'exactly one policy is active');
select is((select (retired.retired_at=active.activated_at)
  from app.candidate_signal_policies retired, app.candidate_signal_policies active
  where retired.id='candidate-signals-2026-09-11-v1' and active.id='candidate-signals-2026-09-12-v2'),
  true,'v1 retires at the instant v2 activates, leaving no active gap');

select throws_ok($sql$update app.candidate_signal_policies
  set policy_json=pg_catalog.jsonb_set(policy_json,'{weights,profile_updated_within_30d}','5'::jsonb)
  where id='candidate-signals-2026-09-12-v2'$sql$,
  '55000',null,'v2 content is immutable');
select throws_ok($sql$update app.candidate_signal_policies set retired_at=null
  where id='candidate-signals-2026-09-11-v1'$sql$,
  '55000',null,'a retired policy cannot be reactivated');
select throws_ok($sql$delete from app.candidate_signal_policies
  where id='candidate-signals-2026-09-12-v2'$sql$,
  '55000',null,'v2 cannot be deleted');
select throws_ok($sql$insert into app.candidate_signal_policies(id,version_number,schema_version,
    policy_json,policy_checksum,activated_at)
  select 'candidate-signals-second-active',99,1,policy_json,policy_checksum,pg_catalog.now()
  from app.candidate_signal_policies where id='candidate-signals-2026-09-12-v2'$sql$,
  '23505',null,'a second active policy is refused while v2 is active');

create function pg_temp.pro185_signals(p_met text[])
returns jsonb language sql stable as $function$
  select pg_catalog.jsonb_build_object('schemaVersion',1,
    'flags',(select pg_catalog.jsonb_object_agg(flag_key,case
        when flag_key=any(p_met) then 'met' else 'not_met' end)
      from pg_catalog.unnest(private.candidate_signal_flag_keys()) flag_key),
    'measures',pg_catalog.jsonb_build_object('company_tenure_months',null,
      'current_role_tenure_months',null))
$function$;

select is(private.candidate_signal_receptivity_score(
    pg_temp.pro185_signals(array['profile_updated_within_30d']),
    (select policy_json from app.candidate_signal_policies where id='candidate-signals-2026-09-12-v2')),
  25,'a met profile-updated flag no longer moves the score under v2');
select is(private.candidate_signal_receptivity_score(
    pg_temp.pro185_signals(array['profile_updated_within_30d','between_jobs']),
    (select policy_json from app.candidate_signal_policies where id='candidate-signals-2026-09-12-v2')),
  60,'every other v2 weight is unchanged');
select is(private.candidate_signal_receptivity_score(
    pg_temp.pro185_signals(array['profile_updated_within_30d']),
    (select policy_json from app.candidate_signal_policies where id='candidate-signals-2026-09-11-v1')),
  30,'an evaluation pinned to v1 keeps its original arithmetic');

select * from finish();
rollback;
