-- PRO-185: receptivity signal policy v2 retires profile_updated_within_30d.
-- Search metadata.updated_at is the provider's refresh time for its cached
-- record, not the person's activity, so v2 keeps every v1 threshold, bound and
-- weight except that one, which becomes 0. v1 is retired and v2 activated in
-- one transaction; stored evaluations keep the policy they pinned. The checksum
-- equals candidateSignalPolicyV2.checksum in packages/domain. Nothing here
-- calls a provider.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260912163200','20260908022000',null);

do $candidate_signal_policy_v2$
declare
  previous_id constant text := 'candidate-signals-2026-09-11-v1';
  previous_checksum constant text :=
    '1d4ead807284324b2383855d8f97b0934cdfd0535e9c69c9dd5f0461d2b4025b';
  policy_id constant text := 'candidate-signals-2026-09-12-v2';
  expected_checksum constant text :=
    '72732dd96eee5c27c4fe0c98f2165969bcc185c6ecc9e4bcde6a0975572a8502';
  expected_json constant jsonb :=
    '{"baselineScore":25,"quadrant":{"likelyToMoveMinimumScore":50,"strongFitTiers":[1,2]},"schemaVersion":1,"scoreMaximum":100,"scoreMinimum":0,"thresholds":{"bigCompanyMinimumHeadcount":1000,"fullyVestedMinimumMonths":46,"headcountDecline6mMaximumBp":-1000,"layoffEventMaximumDays":365,"nextRoundTriggerMaximumDays":180,"postCliffMaximumMonths":18,"postCliffMinimumMonths":12,"preCliffMonthsBelow":12,"profileUpdatedMaximumDays":30,"recentlyLeftMaximumDays":90,"recentlyStartedMonthsBelow":6,"staleFundingMinimumMonths":24,"titleStagnationMinimumMonths":36},"weights":{"between_jobs":35,"big_company_fully_vested":5,"employer_acquired":15,"employer_headcount_decline_6m":15,"employer_layoff_event":20,"employer_next_round_trigger":12,"employer_status_deleted":25,"founder_of_shutdown_company":15,"fully_vested":10,"management_drift":-5,"open_to_work_retrieved":20,"post_cliff_window":10,"pre_cliff":-10,"profile_updated_within_30d":0,"recently_left":5,"recently_started":-25,"stale_funding":8,"title_stagnation":8}}'::jsonb;
  previous_record app.candidate_signal_policies%rowtype;
  activated_value timestamptz := pg_catalog.transaction_timestamp();
begin
  select policy_row.* into previous_record
  from app.candidate_signal_policies policy_row
  where policy_row.id=previous_id
  for update;
  -- Seed only from the exact reviewed active v1 row.
  if previous_record.id is null
    or previous_record.policy_checksum<>previous_checksum
    or previous_record.activated_at is null
    or previous_record.retired_at is not null
    or exists(select 1 from app.candidate_signal_policies policy_row
      where policy_row.id<>previous_id
        and policy_row.activated_at is not null
        and policy_row.retired_at is null) then
    raise exception using errcode='55000',
      message='Signal policy v2 requires the exact reviewed active v1 policy.';
  end if;
  if pg_catalog.jsonb_set(previous_record.policy_json,
      '{weights,profile_updated_within_30d}','0'::jsonb)
      is distinct from expected_json
    or private.strategy_sha256(private.strategy_canonical_json(expected_json))
      <>expected_checksum then
    raise exception using errcode='55000',
      message='Signal policy v2 must differ from v1 only in the retired weight.';
  end if;

  update app.candidate_signal_policies policy_row
  set retired_at=activated_value
  where policy_row.id=previous_id;

  insert into app.candidate_signal_policies(
    id,version_number,schema_version,policy_json,policy_checksum,activated_at
  ) values (
    policy_id,2,1,expected_json,expected_checksum,activated_value
  );
end
$candidate_signal_policy_v2$;

comment on table app.candidate_signal_policies is
  'Immutable, checksummed receptivity signal policies (weights, thresholds, quadrant floor). Exactly one is active; v2 retires the profile-updated weight.';

reset search_path;
reset role;
commit;
