begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-769. The talent pool: people Provena sourced who were good enough for one Role and did not get the job,
-- and people who said "not now", kept so a later Role can be offered them. Two groups enter, per person and
-- origin Role, from the outcome record (PRO-766), the candidacy and the Role:
--   second in line  the CPL approved the person, they were not hired, and the client or the Role ended the
--                   candidacy: the client passed, rejected them after introduction, the person declined an
--                   offer, or the Role was archived while they were still in play
--   not now         they replied "not interested" and every reason chip is a timing chip (bad timing, happy
--                   where they are, not looking); they are not offered again before revisit_after
-- Who never enters: a person the CPL rejected for that Role, a person hired through Provena, a person with
-- an active complaint suppression at any client, a merged person, a person Provena did not find by a search
-- (an import or an unknown path), and anyone who said no for another reason (a decline, or any chip that is
-- not a timing chip). An entry is closed, not deleted, when the person is hired, complains, is merged, has
-- had no usable profile for talent_pool_unusable_profile_days, or no longer qualifies; it reopens when the
-- person qualifies again. The erasure and objection work (PRO-764) recreates
-- private.talent_pool_person_barred_reason to add its exclusion and deletes a person's rows.
--
-- The entry decision, the match rules and every exclusion run here so no outcome record row leaves the
-- database; the domain's talent-pool.ts is the reviewed statement of them and a catalogue test and shared
-- vectors hold the two equal. The one rule SQL does not run is the location rule: a brief's rules and a
-- person's location are both free text, so the application reads them after this answers.
--
-- Matches for a Role. The client is always the Role's: no door takes a client. Candidates are open entries
-- whose last known job (the current stint, else the latest-ending one, from the career facts) is in the
-- Role's function and within one level of its seniority band. Then, each person counted once and in this
-- order: suppressed at the Role's client, already in the Role, works at the client, contacted for any Role
-- within talent_pool_recent_contact_days, before a revisit date, not found by the latest profile refresh.
-- Suppression is read live for every match, the Role's own client included: a not-now close suppresses the
-- person at their origin client, so they are offered to that client again only when a Member lifts it.
-- The opt-in rule: an entry made by client A's decisions is offered to another client's Role only when its
-- stamp is allowed and every current event of the origin unit was allowed when it happened by the policy
-- read now, so a backdated policy takes the entry out before the stored stamp has caught up. Its own client
-- always sees it. A match never carries another client's id, name or Role title, nor that client's Role id.
-- Each match has structured reason parts and a template key the screen renders; the copy is added with the
-- screen. A match is fresh, stale (profile older than profile_refresh_stale_after_days) or refresh_pending
-- (a refresh is open, or the facts are not yet rebuilt from the current snapshot).
--
-- Cost. The read narrows to the distinct people who have an open entry of the Role's function and band by
-- columns alone, ranks them by their best entry, and scans only the first 1000: a constant of the function,
-- not a policy setting, that keeps the read inside the web's statement timeout, so no Member is offered a
-- value to raise. Every check that reads other tables (a usable profile, the barring reasons, the exclusions,
-- freshness) runs once for each scanned person, never once for each entry. The people beyond the ceiling are
-- not scanned and the answer says how many there were as truncatedCount.
--
-- A person with a current snapshot that was redacted, or whose person or origin unit is gone from the
-- outcome record, is never returned: those are read live, not only when the refresh pass next runs.
--
-- Retention. A pool entry is the reason Provena keeps a person's profile past a search, so both snapshot
-- redaction rules gain a hold on the current snapshot of a person with an open entry.
--
-- Doors, none of which raises for a business refusal:
--   private.refresh_talent_pool_entries            worker   one page of the pass that keeps entries current
--   private.load_role_pool_matches                 worker   matches for a Role
--   private.load_talent_pool                       worker   a page of entries
--   private.load_role_pool_matches_for_member      web      an active Member
--   private.load_talent_pool_for_member            web      an active Member
--
-- Lock order. The refresh door takes the one state row for update skip locked (busy when held), then the
-- entry rows of one person at a time for update, in origin Role order, people in id order. Those are the only
-- rows it locks: it inserts and updates only entries, and it reads every other table with plain selects, no
-- FOR SHARE or FOR UPDATE. The four ids of an entry are not foreign keys, so an insert takes no FOR KEY SHARE
-- lock on a person, Role, Company or candidacy. The doors that lock a candidacy for update (the triage link
-- scope, the transition, stage and Slack decision doors, the suppression cascade) therefore never wait for a
-- refresh page, and no cycle with one is possible whatever order either takes its rows in. The refresh door
-- is the only writer of the two new tables, one transaction of at most 1000 people. The read doors take no
-- lock. The two changed redaction functions keep their own locks on snapshots and only read entries and
-- people, so they cannot form a cycle either. Every reader treats an id whose row is gone as a person or
-- unit that is not offered, so nothing relies on the missing keys; the pass closes such an entry as
-- no_longer_eligible. The erasure work (PRO-764) deletes a person's entries itself: nothing cascades.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.people') is null
    or pg_catalog.to_regclass('app.candidacies') is null
    or pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.company_suppressions') is null
    or pg_catalog.to_regclass('app.company_suppression_identifiers') is null
    or pg_catalog.to_regclass('app.company_data_use_policies') is null
    or pg_catalog.to_regclass('app.outcome_events') is null
    or pg_catalog.to_regclass('app.talent_role_kinds') is null
    or pg_catalog.to_regclass('app.person_career_facts') is null
    or pg_catalog.to_regclass('app.person_employment_stints') is null
    or pg_catalog.to_regclass('app.person_profile_snapshots') is null
    or pg_catalog.to_regclass('app.person_profile_refreshes') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_results') is null
    or pg_catalog.to_regclass('app.market_company_identifiers') is null
    or pg_catalog.to_regclass('app.talent_intelligence_policy_versions') is null
    or pg_catalog.to_regclass('app.schema_revisions') is null
    or (select pg_catalog.count(*) from pg_catalog.pg_attribute as attribute_row
        where attribute_row.attrelid = 'app.outcome_events'::pg_catalog.regclass
          and not attribute_row.attisdropped
          and attribute_row.attname in (
            'id', 'person_id', 'person_detached_at', 'role_id', 'company_id', 'occurred_at', 'stage',
            'outcome', 'reason_list', 'reason_codes', 'found_path', 'training_use',
            'superseded_by_event_id')) <> 13
    or (select pg_catalog.count(*) from pg_catalog.pg_attribute as attribute_row
        where attribute_row.attrelid = 'app.talent_intelligence_policy_versions'::pg_catalog.regclass
          and not attribute_row.attisdropped
          and attribute_row.attname = 'profile_refresh_stale_after_days') <> 1
    or pg_catalog.to_regprocedure('private.find_person_suppression(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.person_contact_identifiers(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.company_training_use_allowed_at(uuid,timestamp with time zone)') is null
    or pg_catalog.to_regprocedure('private.current_talent_intelligence_policy()') is null
    or pg_catalog.to_regprocedure('private.talent_role_function_is_known(text)') is null
    or pg_catalog.to_regprocedure('private.person_employment_seniority_is_known(text)') is null
    or pg_catalog.to_regprocedure('private.talent_role_seniority_rank(text)') is null
    or pg_catalog.to_regprocedure('private.outcome_reason_code_group(text)') is null
    or pg_catalog.to_regprocedure('private.outcome_event_reason_codes_are_valid(text[])') is null
    or pg_catalog.to_regprocedure('private.person_profile_fresh_at(uuid)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_company_name_key(text)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_company_domain_key(text)') is null
    or pg_catalog.to_regprocedure(
      'private.redact_expired_filtered_profile_snapshots(integer,timestamp with time zone)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_expired_reject_snapshots(timestamp with time zone)') is null
    or (select pg_catalog.max(limit_row.ordinal)
        from private.talent_intelligence_policy_limits() as limit_row) is distinct from 53
  then
    raise exception 'The talent pool prerequisites are missing.';
  end if;
  if pg_catalog.to_regclass('app.talent_pool_entries') is not null
    or pg_catalog.to_regclass('app.talent_pool_refresh_state') is not null
    or pg_catalog.to_regclass('app.company_suppressions_complaint_idx') is not null
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid =
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass
        and attribute_row.attname in (
          'talent_pool_not_now_revisit_months', 'talent_pool_recent_contact_days',
          'talent_pool_unusable_profile_days')
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and (proc_row.proname like '%talent\_pool%'
          or proc_row.proname like '%role\_pool\_match%'
          or proc_row.proname = 'decide_talent_pool_entry'))
  then
    raise exception 'A talent pool object already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Talent intelligence policy: the revisit months, the contact days and the unusable profile days
-- ---------------------------------------------------------------------------

-- The policy version is immutable and adding a defaulted column fires no row trigger, so version 1 and every
-- later version read these values without an update.
alter table app.talent_intelligence_policy_versions
  add column talent_pool_not_now_revisit_months smallint not null default 6,
  add column talent_pool_recent_contact_days smallint not null default 90,
  add column talent_pool_unusable_profile_days smallint not null default 730,
  add constraint talent_intelligence_policy_versions_pool_revisit_check check (
    talent_pool_not_now_revisit_months between 1 and 120),
  add constraint talent_intelligence_policy_versions_pool_contact_check check (
    talent_pool_recent_contact_days between 1 and 3650),
  add constraint talent_intelligence_policy_versions_pool_unusable_check check (
    talent_pool_unusable_profile_days between 30 and 3650);

comment on column app.talent_intelligence_policy_versions.talent_pool_not_now_revisit_months is
  'PRO-769. Whole months after a "not now" reply before the person is offered again, counted from the reply''s UTC date and clamped to the end of a shorter month. 6 by default. Read by the next talent pool refresh pass, which moves the revisit date of every open not-now entry.';
comment on column app.talent_intelligence_policy_versions.talent_pool_recent_contact_days is
  'PRO-769. Days after Provena contacted a person for any Role during which the talent pool does not offer them for another Role. 90 by default. Read by every match at the time of the read.';
comment on column app.talent_intelligence_policy_versions.talent_pool_unusable_profile_days is
  'PRO-769. Days without a usable profile (none, a redacted one, or one not found or refreshed since) after which a pool entry is closed. 730 by default. Read by the next talent pool refresh pass.';

create or replace function private.talent_intelligence_policy_limits()
returns table (ordinal integer, setting_key text, kind text, minimum numeric, maximum numeric)
language sql
immutable
security definer
set search_path = ''
as $function$
  select limit_row.ordinal, limit_row.setting_key, limit_row.kind, limit_row.minimum, limit_row.maximum
  from (values
    (1, 'daily_cap_micro_usd', 'integer', 1000000, 500000000),
    (2, 'reservation_timeout_minutes', 'integer', 5, 1440),
    (3, 'company_lookup_reserve_micro_usd', 'integer', 1000, 100000),
    (4, 'peer_tracking_daily_limit', 'integer', 0, 200),
    (5, 'manual_refresh_daily_limit', 'integer', 0, 10),
    (6, 'manual_refresh_max_companies', 'integer', 1, 2000),
    (7, 'refresh_headcount_move_min_percent', 'integer', 1, 100),
    (8, 'refresh_headcount_move_min_people', 'integer', 1, 10000),
    (9, 'refresh_openness_move_min_points', 'integer', 1, 100),
    (10, 'market_leadership_arrival_fade_months', 'integer', 1, 120),
    (11, 'market_tender_offer_fade_months', 'integer', 1, 120),
    (12, 'company_enrichment_reserve_micro_usd', 'integer', 100000, 5000000),
    (13, 'crustdata_credit_price_micro_usd', 'integer', 10000, 2000000),
    (14, 'company_enrichment_daily_limit_micro_usd', 'integer', 0, 500000000),
    (15, 'company_enrichment_not_found_retry_days', 'integer', 30, 365),
    (16, 'market_recent_raise_months', 'integer', 1, 36),
    (17, 'market_recent_raise_strength_level', 'integer', 1, 3),
    (18, 'market_function_shrinking_months', 'integer', 3, 24),
    (19, 'market_function_shrinking_min_decline_percent', 'integer', 1, 100),
    (20, 'market_function_shrinking_high_decline_percent', 'integer', 1, 100),
    (21, 'market_function_shrinking_min_team_headcount', 'integer', 1, 10000),
    (22, 'market_function_shrinking_min_gap_percent', 'integer', 1, 100),
    (23, 'market_hiring_slowdown_average_months', 'integer', 3, 12),
    (24, 'market_hiring_slowdown_min_drop_percent', 'integer', 1, 100),
    (25, 'market_hiring_slowdown_min_average_open_jobs', 'integer', 1, 100000),
    (26, 'market_hiring_slowdown_strength_level', 'integer', 1, 3),
    (27, 'market_enrichment_fresh_days', 'integer', 31, 365),
    (28, 'company_as_of_headcount_tolerance_months', 'integer', 1, 12),
    (29, 'company_early_joiner_headcount_under', 'integer', 2, 100000),
    (30, 'company_early_joiner_before_stage_rank', 'integer', 1, 11),
    (31, 'tenure_baseline_min_company_stints', 'integer', 10, 1000),
    (32, 'tenure_baseline_min_size_band_stints', 'integer', 10, 10000),
    (33, 'tenure_baseline_max_age_years', 'integer', 1, 30),
    (34, 'tenure_typical_from_percent', 'integer', 1, 99),
    (35, 'tenure_longer_from_percent', 'integer', 101, 199),
    (36, 'tenure_much_longer_from_percent', 'integer', 200, 1000),
    (37, 'profile_refresh_stale_after_days', 'integer', 30, 730),
    (38, 'profile_refresh_min_interval_days', 'integer', 7, 365),
    (39, 'profile_refresh_not_found_retry_days', 'integer', 30, 365),
    (40, 'profile_refresh_reserve_micro_usd', 'integer', 100000, 5000000),
    (41, 'profile_refresh_daily_limit_micro_usd', 'integer', 0, 500000000),
    (42, 'role_study_max_age_days', 'integer', 7, 365),
    (43, 'role_study_sample_limit', 'integer', 30, 500),
    (44, 'role_study_minimum_sample', 'integer', 10, 500),
    (45, 'role_study_feeder_minimum_people', 'integer', 3, 50),
    (46, 'role_study_title_minimum_people', 'integer', 2, 50),
    (47, 'role_study_minimum_companies', 'integer', 1, 50),
    (48, 'role_study_size_range_percent', 'integer', 110, 2000),
    (49, 'role_study_reserve_micro_usd_per_result', 'integer', 1000, 100000),
    (50, 'role_study_daily_limit_micro_usd', 'integer', 0, 500000000),
    (51, 'role_study_peer_tracking_count', 'integer', 0, 25),
    (52, 'outcome_stats_window_months', 'integer', 3, 60),
    (53, 'outcome_stats_minimum_sample', 'integer', 10, 1000),
    (54, 'talent_pool_not_now_revisit_months', 'integer', 1, 36),
    (55, 'talent_pool_recent_contact_days', 'integer', 30, 365),
    (56, 'talent_pool_unusable_profile_days', 'integer', 180, 1825)
  ) as limit_row (ordinal, setting_key, kind, minimum, maximum)
  order by limit_row.ordinal;
$function$;

comment on function private.talent_intelligence_policy_limits() is
  'PRO-750. The inclusive limits of every setting a Member may change, in the column order of app.talent_intelligence_policy_versions: the setting, its kind (integer) and its minimum and maximum. The domain''s talentIntelligencePolicySettings holds the same table. The table check of app.talent_intelligence_policy_changes reads it, and a restore checks every row again, so raising a minimum or lowering a maximum needs a migration that first deals with the change rows already written, or an older backup would no longer restore. Widening a limit is safe. Helper, granted to no runtime. PRO-752 added the company lookup reserve and the peer tracking daily limit. PRO-753 added the manual refresh daily limit and company maximum and the three change thresholds. PRO-756 added the leadership arrival and tender offer fades. PRO-754 added the company enrichment reserve, the Crustdata credit price, the enrichment daily limit and the not found retry days. PRO-755 added the market data rule settings: the recent raise months and strength, the team shrinking window, declines, minimum team and gap, the hiring slowdown average, drop, minimum average and strength, and the days an enrichment stays fresh. PRO-758 added the as of headcount tolerance and the two early joiner settings. PRO-761 added the tenure baseline minimums, age limit and comparison percentages. PRO-765 added the profile refresh stale age, minimum interval, not found wait, reserve and daily limit. PRO-760 added the role study age, sample limit, minimum sample, feeder and title minimums, minimum companies, size range, reserve per result, daily limit and peer count. PRO-768 added the outcome stats window and minimum sample. PRO-769 added the talent pool revisit months, recent contact days and unusable profile days.';

-- ---------------------------------------------------------------------------
-- 2. A read index for the barring rule
-- ---------------------------------------------------------------------------

-- A complaint at any client bars a person from the pool everywhere, so the rule asks which complaint
-- suppressions are active. They are few, so the partial index keeps that a short walk however many
-- suppressions the clients hold.
create index company_suppressions_complaint_idx
  on app.company_suppressions (company_id)
  where is_active and reason = 'complaint';

comment on index app.company_suppressions_complaint_idx is
  'PRO-769. The active complaint suppressions, for the talent pool''s barring rule.';

-- ---------------------------------------------------------------------------
-- 3. Tables
-- ---------------------------------------------------------------------------

create table app.talent_pool_entries (
  id uuid not null default pg_catalog.gen_random_uuid(),
  person_id uuid not null,
  origin_role_id uuid not null,
  origin_company_id uuid not null,
  origin_candidacy_id uuid not null,
  rule_version smallint not null,
  kind text not null,
  furthest_stage text not null,
  ended_by text not null,
  ended_at timestamptz not null,
  ended_reason_list text,
  ended_reason_codes text[] not null default '{}'::pg_catalog.text[],
  origin_role_filled boolean not null,
  origin_training_use text not null,
  origin_function_key text,
  origin_seniority_min text,
  origin_seniority_max text,
  last_job_function_key text,
  last_job_seniority_min text,
  last_job_seniority_max text,
  last_job_facts_snapshot_id uuid,
  revisit_after date,
  status text not null,
  closed_reason text,
  closed_at timestamptz,
  entered_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint talent_pool_entries_pkey primary key (id),
  constraint talent_pool_entries_person_role_key unique (person_id, origin_role_id),
  constraint talent_pool_entries_rule_version_check check (rule_version = 1),
  constraint talent_pool_entries_kind_check check (kind in ('second_in_line', 'not_now')),
  constraint talent_pool_entries_stage_check check (
    furthest_stage in ('cpl_approved', 'sent_to_client', 'client_approved', 'interviewed', 'reached_offer')),
  constraint talent_pool_entries_ended_by_check check (
    ended_by in ('client_passed', 'rejected_by_client', 'offer_declined', 'role_closed', 'not_now_reply')),
  constraint talent_pool_entries_kind_ended_by_check check (
    (kind = 'not_now') = (ended_by = 'not_now_reply')),
  constraint talent_pool_entries_reason_list_check check (
    ended_reason_list is null
    or ended_reason_list in ('slack_client_pass_reasons', 'triage_not_interested_chips')),
  constraint talent_pool_entries_reason_codes_check check (
    private.outcome_event_reason_codes_are_valid(ended_reason_codes)
    and (ended_reason_list is not null or pg_catalog.cardinality(ended_reason_codes) = 0)),
  constraint talent_pool_entries_reason_source_check check (
    (ended_by = 'not_now_reply' and ended_reason_list is not distinct from 'triage_not_interested_chips')
    or (ended_by = 'client_passed'
      and (ended_reason_list is null or ended_reason_list = 'slack_client_pass_reasons'))
    or (ended_by in ('rejected_by_client', 'offer_declined', 'role_closed')
      and ended_reason_list is null)),
  constraint talent_pool_entries_training_use_check check (
    origin_training_use in ('allowed', 'denied', 'unknown')),
  constraint talent_pool_entries_origin_kind_check check (
    ((origin_function_key is null) = (origin_seniority_min is null)
      and (origin_function_key is null) = (origin_seniority_max is null))
    and (origin_function_key is null
      or (private.talent_role_function_is_known(origin_function_key)
        and private.talent_role_seniority_rank(origin_seniority_min) is not null
        and private.talent_role_seniority_rank(origin_seniority_max) is not null
        and private.talent_role_seniority_rank(origin_seniority_min)
          <= private.talent_role_seniority_rank(origin_seniority_max)))),
  constraint talent_pool_entries_last_job_check check (
    ((last_job_function_key is null) = (last_job_seniority_min is null)
      and (last_job_function_key is null) = (last_job_seniority_max is null)
      and (last_job_function_key is null) = (last_job_facts_snapshot_id is null))
    and (last_job_function_key is null
      or (private.talent_role_function_is_known(last_job_function_key)
        and private.person_employment_seniority_is_known(last_job_seniority_min)
        and private.person_employment_seniority_is_known(last_job_seniority_max)
        and ((last_job_seniority_min = 'unknown') = (last_job_seniority_max = 'unknown'))))),
  constraint talent_pool_entries_revisit_check check (
    (kind = 'not_now') = (revisit_after is not null)),
  constraint talent_pool_entries_status_check check (status in ('open', 'closed')),
  constraint talent_pool_entries_closed_check check (
    ((status = 'closed') = (closed_reason is not null))
    and ((closed_reason is null) = (closed_at is null))
    and (closed_reason is null
      or closed_reason in ('hired', 'complaint', 'merged', 'no_usable_profile', 'no_longer_eligible')))
);

comment on table app.talent_pool_entries is
  'PRO-769. One row per person and origin Role for a person Provena sourced who was good enough for that Role and did not get the job (second_in_line: the client or the Role ended the candidacy after the CPL approved them) or who said not now (not_now: a not-interested reply with timing chips only). Personal data: the reason Provena keeps a person''s profile past the end of a search. Codes and words only, no text. Written only by private.refresh_talent_pool_entries, which re-derives every row from the outcome record, the candidacy and the Role; an entry closes with a reason and reopens when the person qualifies again. The erasure door of talent intelligence deletes a person''s rows. Not part of the training dataset. The four ids it holds (person, origin Role, origin Company and origin candidacy) are not foreign keys, as the outcome record''s are not: a foreign key makes every insert of a refresh page take FOR KEY SHARE on the referenced rows until the page commits, which blocks the doors that lock a candidacy FOR UPDATE and can deadlock with them. Every reader therefore treats an id whose row is gone as an entry that is not offered, and the refresh pass closes it.';
comment on column app.talent_pool_entries.person_id is
  'The person; not a foreign key. An entry of a person who is hired, has a complaint suppression at any client or is merged is closed, never offered, and so is one whose person is gone.';
comment on column app.talent_pool_entries.origin_role_id is
  'The Role whose search found the person and whose decisions made the entry; not a foreign key. A match shows it only to the Role''s own client.';
comment on column app.talent_pool_entries.origin_company_id is
  'The client of the origin Role; not a foreign key.';
comment on column app.talent_pool_entries.origin_candidacy_id is
  'The candidacy of the person for the origin Role; not a foreign key.';
comment on column app.talent_pool_entries.rule_version is
  'The version of the rule that decided the entry. 1 is the only one.';
comment on column app.talent_pool_entries.kind is
  'second_in_line or not_now.';
comment on column app.talent_pool_entries.furthest_stage is
  'How far the person got for the origin Role: cpl_approved, sent_to_client, client_approved, interviewed or reached_offer.';
comment on column app.talent_pool_entries.ended_by is
  'Why the candidacy ended: client_passed, rejected_by_client, offer_declined, role_closed (the Role was archived while the person was in play) or not_now_reply.';
comment on column app.talent_pool_entries.ended_at is
  'When it ended: the reply''s time for not now, the client decision''s or the pipeline event''s time, or the Role''s archived_at.';
comment on column app.talent_pool_entries.ended_reason_list is
  'The outcome record list the ended reason codes came from: slack_client_pass_reasons for a client pass that has reasons, triage_not_interested_chips for not now, else null.';
comment on column app.talent_pool_entries.ended_reason_codes is
  'The coded reasons of the end, word for word. A Role Brain item code (brain:<id>) is kept here and grouped as role_brain_item whenever a door returns it.';
comment on column app.talent_pool_entries.origin_role_filled is
  'Whether another person has a current hired event on the origin Role or a hired candidacy there.';
comment on column app.talent_pool_entries.origin_training_use is
  'allowed when every current event of the origin unit was stamped allowed, denied when any was denied, else unknown. A stored stamp that can lag: a match checks the policy again.';
comment on column app.talent_pool_entries.origin_function_key is
  'The function of the origin Role''s recorded kind, null when it has none.';
comment on column app.talent_pool_entries.last_job_function_key is
  'The function of the person''s last known job: the current stint of their career facts, else the latest-ending one. Null when they have no built facts or no stint.';
comment on column app.talent_pool_entries.last_job_facts_snapshot_id is
  'The snapshot the career facts the last job came from were built from. Not a foreign key, because facts are replaced as a set; a match compares it with the facts now and the person''s current snapshot, and a difference is refresh_pending.';
comment on column app.talent_pool_entries.revisit_after is
  'For not_now only: the first UTC date the person may be offered again, the reply''s date plus talent_pool_not_now_revisit_months.';
comment on column app.talent_pool_entries.status is
  'open (offered to Roles) or closed with closed_reason.';
comment on column app.talent_pool_entries.closed_reason is
  'hired, complaint, merged, no_usable_profile or no_longer_eligible.';

create index talent_pool_entries_match_idx
  on app.talent_pool_entries (last_job_function_key)
  where status = 'open';

comment on index app.talent_pool_entries_match_idx is
  'PRO-769. A match reads the open entries of one function.';

create table app.talent_pool_refresh_state (
  singleton boolean not null default true,
  after_person_id uuid,
  pass_started_at timestamptz,
  last_pass_completed_at timestamptz,
  passes_completed bigint not null default 0,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint talent_pool_refresh_state_pkey primary key (singleton),
  constraint talent_pool_refresh_state_singleton_check check (singleton),
  constraint talent_pool_refresh_state_passes_check check (passes_completed >= 0)
);

comment on table app.talent_pool_refresh_state is
  'PRO-769. The one row that says where the talent pool refresh pass resumes: the last person it handled (null at the start of a pass), when the pass began and finished, and how many passes have finished. Holds no personal data. Written only by private.refresh_talent_pool_entries, which locks it for update skip locked so two runs never overlap. Recreated by the migration after a restore, so a restored database starts a pass from the beginning.';
comment on column app.talent_pool_refresh_state.after_person_id is
  'The greatest person id the current pass has handled; null when the next call starts a pass.';

insert into app.talent_pool_refresh_state (singleton) values (true);

do $tables$
declare table_name text;
begin
  foreach table_name in array array['talent_pool_entries', 'talent_pool_refresh_state'] loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name
    );
    execute pg_catalog.format(
      'revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup, provena_dataset_reader',
      table_name
    );
    execute pg_catalog.format(
      'grant select on app.%I to provena_backup', table_name
    );
    execute pg_catalog.format(
      'create policy backup_select on app.%I for select to provena_backup using (true)',
      table_name
    );
  end loop;
end
$tables$;

-- ---------------------------------------------------------------------------
-- 4. Pure helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- The furthest stage of a unit from what it reached. The domain's talentPoolFurthestStage is the same rule.
create function private.talent_pool_furthest_stage(
  p_sent boolean,
  p_client_approved boolean,
  p_interviewed boolean,
  p_reached_offer boolean
)
returns text
language sql
immutable
security definer
set search_path = ''
as $function$
  select case
    when coalesce(p_reached_offer, false) then 'reached_offer'
    when coalesce(p_interviewed, false) then 'interviewed'
    when coalesce(p_client_approved, false) then 'client_approved'
    when coalesce(p_sent, false) then 'sent_to_client'
    else 'cpl_approved'
  end
$function$;

-- The entry decision, first rule wins; the domain's decideTalentPoolEntry is the same table. A person
-- enters when the client or the Role ended a candidacy the CPL had approved, or when they replied not
-- interested for timing reasons only. One row: the kind and ended_by of an entry, or the code of why not.
create function private.decide_talent_pool_entry(
  p_candidacy_state text,
  p_cpl_approved boolean,
  p_cpl_rejected boolean,
  p_found_path text,
  p_role_archived boolean,
  p_triage_outcome text,
  p_triage_codes text[]
)
returns table (kind text, ended_by text, not_entered_code text)
language plpgsql
immutable
security definer
set search_path = ''
as $function$
declare
  codes constant text[] := coalesce(p_triage_codes, '{}'::pg_catalog.text[]);
begin
  if p_candidacy_state is null then
    return query select null::text, null::text, 'no_candidacy'::text;
  elsif p_candidacy_state = 'hired' then
    return query select null::text, null::text, 'hired'::text;
  elsif not coalesce(p_cpl_approved, false) or coalesce(p_cpl_rejected, false)
    or p_candidacy_state in ('surfaced', 'cpl_rejected')
  then
    return query select null::text, null::text, 'not_cpl_approved'::text;
  elsif p_found_path is null or p_found_path not in ('autonomous_search', 'chat_search') then
    return query select null::text, null::text, 'not_sourced_by_provena'::text;
  elsif p_triage_outcome = 'not_interested'
    and pg_catalog.cardinality(codes) > 0
    and codes <@ array['bad_timing', 'happy_where_they_are', 'not_looking']::pg_catalog.text[]
  then
    return query select 'not_now'::text, 'not_now_reply'::text, null::text;
  elsif p_triage_outcome is not null then
    return query select null::text, null::text, 'closed_by_reply'::text;
  elsif p_candidacy_state in ('client_passed', 'rejected_by_client', 'offer_declined') then
    return query select 'second_in_line'::text, p_candidacy_state, null::text;
  elsif coalesce(p_role_archived, false) and p_candidacy_state in (
    'cpl_approved', 'published', 'in_sequence', 'replied', 'submitted', 'client_approved',
    'introduced', 'scheduled', 'interviewing', 'offer')
  then
    return query select 'second_in_line'::text, 'role_closed'::text, null::text;
  else
    return query select null::text, null::text, 'in_progress'::text;
  end if;
end
$function$;

-- The day a not-now entry may be offered again. PostgreSQL adds the months and clamps to the end of a shorter
-- month; the domain's talentPoolRevisitAfter does the same.
create function private.talent_pool_revisit_after(p_ended_on date, p_months integer)
returns date
language sql
immutable
security definer
set search_path = ''
as $function$
  select (p_ended_on + pg_catalog.make_interval(months => p_months))::date
$function$;

-- Whether a person's last job is within one level of a Role's band. False, never null, when a level is not
-- on the ladder, so unknown never fits.
create function private.talent_pool_seniority_fits(
  p_role_min text,
  p_role_max text,
  p_person_min text,
  p_person_max text
)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce(
    private.talent_role_seniority_rank(p_person_min) <= private.talent_role_seniority_rank(p_role_max) + 1
    and private.talent_role_seniority_rank(p_person_max) >= private.talent_role_seniority_rank(p_role_min) - 1,
    false)
$function$;

-- The reason codes of an entry as a door returns them: a code naming a Role Brain item is one word, each word
-- once, in the order it first appears.
create function private.talent_pool_grouped_codes(p_codes text[])
returns jsonb
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce(pg_catalog.jsonb_agg(grouped.code_word order by grouped.first_place),
    '[]'::pg_catalog.jsonb)
  from (
    select private.outcome_reason_code_group(code_row.value) as code_word,
      pg_catalog.min(code_row.place) as first_place
    from pg_catalog.unnest(p_codes) with ordinality as code_row(value, place)
    group by private.outcome_reason_code_group(code_row.value)
  ) as grouped
$function$;

-- ---------------------------------------------------------------------------
-- 5. Reading helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- Why a person is barred from the pool, or null. In this order: merged into another person, hired through
-- Provena (a current hired event or a hired candidacy), or an active complaint suppression at any client,
-- matched by the person or by a contact identifier as private.find_person_suppression matches it, without
-- the client filter. Every reader goes through here; the erasure and objection work (PRO-764) recreates it to
-- add its exclusion first. A person who does not exist is not barred, because an entry cannot outlive them.
create function private.talent_pool_person_barred_reason(p_person_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if exists (
    select 1 from app.people as person_row
    where person_row.id = p_person_id and person_row.merged_into_person_id is not null
  ) then
    return 'merged';
  end if;
  if exists (
    select 1 from app.outcome_events as event_row
    where event_row.person_id = p_person_id and event_row.stage = 'hired'
      and event_row.superseded_by_event_id is null
  ) or exists (
    select 1 from app.candidacies as candidacy_row
    where candidacy_row.person_id = p_person_id
      and candidacy_row.current_pipeline_state::text = 'hired'
  ) then
    return 'hired';
  end if;
  if exists (
    select 1 from app.company_suppressions as suppression_row
    where suppression_row.is_active and suppression_row.reason = 'complaint'
      and (suppression_row.person_id = p_person_id
        or exists (
          select 1 from app.company_suppression_identifiers as identifier_row
          join private.person_contact_identifiers(p_person_id) as actual
            on actual.kind = identifier_row.kind
            and actual.normalized_value = identifier_row.normalized_value
          where identifier_row.company_id = suppression_row.company_id
            and identifier_row.suppression_id = suppression_row.id))
  ) then
    return 'complaint';
  end if;
  return null;
end
$function$;

-- The job a person last held, from their built career facts: the stint at the current ordinal, else the stint
-- that ended last (the end, else the span's end, else the start; no date last), then the lowest ordinal. No
-- row when they have no built facts or no stint. The facts' snapshot comes with it so a reader can tell when
-- the facts moved on.
create function private.talent_pool_last_known_job(p_person_id uuid)
returns table (
  function_key text,
  seniority_min text,
  seniority_max text,
  facts_snapshot_id uuid
)
language sql
stable
security definer
set search_path = ''
as $function$
  select stint_row.function_key, stint_row.seniority_min, stint_row.seniority_max,
    facts_row.profile_snapshot_id
  from app.person_career_facts as facts_row
  join app.person_employment_stints as stint_row on stint_row.person_id = facts_row.person_id
  where facts_row.person_id = p_person_id and facts_row.build_status = 'built'
  order by coalesce(stint_row.ordinal = facts_row.current_stint_ordinal, false) desc,
    coalesce(stint_row.end_month, stint_row.span_end_month, stint_row.start_month) desc nulls last,
    stint_row.ordinal
  limit 1
$function$;

-- Whether a current stint of the person is at the client: the stint's employer domain is the client's domain
-- key, its employer name has the client's name key, or the tracked company it links to holds the client's
-- domain as an identifier. A key that is missing or empty matches nothing.
create function private.talent_pool_works_at_company(p_person_id uuid, p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from app.companies as company_row
    cross join lateral (
      select private.autonomous_sourcing_company_domain_key(company_row.primary_domain::text) as domain_key,
        nullif(private.autonomous_sourcing_company_name_key(company_row.name), '') as name_key
    ) as client_key
    join app.person_employment_stints as stint_row
      on stint_row.person_id = p_person_id and stint_row.is_current
    where company_row.id = p_company_id
      and (
        (client_key.domain_key is not null and stint_row.employer_domain = client_key.domain_key)
        or (client_key.name_key is not null
          and nullif(private.autonomous_sourcing_company_name_key(stint_row.employer_name), '')
            = client_key.name_key)
        or (client_key.domain_key is not null and stint_row.market_company_id is not null
          and exists (
            select 1 from app.market_company_identifiers as identifier_row
            where identifier_row.market_company_id = stint_row.market_company_id
              and identifier_row.kind = 'domain'
              and identifier_row.value = client_key.domain_key)))
  )
$function$;

-- The opt-in rule at read time. True when the origin unit has current events and every one of them was
-- allowed when it happened by the policy in force then, read now, so a policy recorded later with an earlier
-- date takes an entry out before the stored stamp has caught up. False with no current event.
create function private.talent_pool_origin_opted_in(p_person_id uuid, p_role_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
      select 1 from app.outcome_events as event_row
      where event_row.person_id = p_person_id and event_row.role_id = p_role_id
        and event_row.superseded_by_event_id is null)
    and not exists (
      select 1 from app.outcome_events as event_row
      where event_row.person_id = p_person_id and event_row.role_id = p_role_id
        and event_row.superseded_by_event_id is null
        and not private.company_training_use_allowed_at(event_row.company_id, event_row.occurred_at))
$function$;

-- Whether an open entry may be returned now: the person is not barred, and the origin unit's CPL or triage
-- event is still attached to them in the outcome record, which an erasure takes away at once. Read for
-- every listed open entry, so a list does not wait for the refresh pass to close the row. A match reads the
-- same two halves apart (the bar once for each person, the unit for each entry), so keep them equal.
create function private.talent_pool_entry_is_live(p_person_id uuid, p_origin_role_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
      select 1 from app.outcome_events as event_row
      where event_row.person_id = p_person_id and event_row.role_id = p_origin_role_id
        and event_row.superseded_by_event_id is null
        and event_row.stage in ('cpl_reviewed', 'triage_closed'))
    and private.talent_pool_person_barred_reason(p_person_id) is null
$function$;

-- One row for each Role in which the person has a current CPL review or triage close: what the unit's
-- current events, candidacy and Role say, in Role id order. Timestamps are of the latest current event of
-- that kind. Reads only; takes no lock. The refresh door decides each row with decide_talent_pool_entry.
--   sent_to_client      a submitted, client_decided or introduced event, or a candidacy state from submitted on
--   client_approved     a client approval, an introduced or scheduled event, or a state from client_approved on
--   interviewed         an interviewing event or a state of interviewing, offer or offer_declined
--   reached_offer       an offer or offer_declined event, or a state of offer or offer_declined
--   origin_training_use allowed when every current event is allowed, denied when any is denied, else unknown
create function private.talent_pool_unit_facts(p_person_id uuid)
returns table (
  origin_role_id uuid,
  origin_company_id uuid,
  origin_candidacy_id uuid,
  candidacy_state text,
  cpl_approved boolean,
  cpl_rejected boolean,
  found_path text,
  role_archived boolean,
  role_archived_at timestamptz,
  sent_to_client boolean,
  client_approved boolean,
  interviewed boolean,
  reached_offer boolean,
  triage_outcome text,
  triage_codes text[],
  triage_at timestamptz,
  client_passed_at timestamptz,
  client_pass_reason_list text,
  client_pass_reason_codes text[],
  rejected_by_client_at timestamptz,
  offer_declined_at timestamptz,
  origin_role_filled boolean,
  origin_training_use text
)
language sql
stable
security definer
set search_path = ''
as $function$
  with current_events as materialized (
    select event_row.id, event_row.role_id, event_row.stage, event_row.outcome, event_row.reason_list,
      event_row.reason_codes, event_row.found_path, event_row.training_use, event_row.occurred_at
    from app.outcome_events as event_row
    where event_row.person_id = p_person_id and event_row.superseded_by_event_id is null
  ),
  units as (
    select distinct event_row.role_id
    from current_events as event_row
    where event_row.stage in ('cpl_reviewed', 'triage_closed')
  )
  select role_row.id, role_row.company_id, candidacy_row.id,
    candidacy_row.current_pipeline_state::text,
    exists (
      select 1 from current_events as event_row
      where event_row.role_id = unit.role_id and event_row.stage = 'cpl_reviewed'
        and event_row.outcome = 'approved'),
    exists (
      select 1 from current_events as event_row
      where event_row.role_id = unit.role_id and event_row.stage = 'cpl_reviewed'
        and event_row.outcome = 'rejected'),
    coalesce((
      select event_row.found_path from current_events as event_row
      where event_row.role_id = unit.role_id and event_row.found_path <> 'unknown'
      order by event_row.occurred_at, event_row.id
      limit 1), 'unknown'),
    role_row.status::text = 'archived',
    role_row.archived_at,
    exists (
        select 1 from current_events as event_row
        where event_row.role_id = unit.role_id
          and event_row.stage in ('submitted', 'client_decided', 'introduced'))
      or coalesce(candidacy_row.current_pipeline_state::text in (
        'submitted', 'client_approved', 'client_passed', 'introduced', 'scheduled', 'interviewing',
        'offer', 'offer_declined', 'rejected_by_client'), false),
    exists (
        select 1 from current_events as event_row
        where event_row.role_id = unit.role_id
          and ((event_row.stage = 'client_decided' and event_row.outcome = 'approved')
            or event_row.stage in ('introduced', 'scheduled')))
      or coalesce(candidacy_row.current_pipeline_state::text in (
        'client_approved', 'introduced', 'scheduled', 'interviewing', 'offer', 'offer_declined'), false),
    exists (
        select 1 from current_events as event_row
        where event_row.role_id = unit.role_id and event_row.stage = 'interviewing')
      or coalesce(candidacy_row.current_pipeline_state::text in (
        'interviewing', 'offer', 'offer_declined'), false),
    exists (
        select 1 from current_events as event_row
        where event_row.role_id = unit.role_id and event_row.stage in ('offer', 'offer_declined'))
      or coalesce(candidacy_row.current_pipeline_state::text in ('offer', 'offer_declined'), false),
    triage.outcome,
    coalesce(triage.reason_codes, '{}'::pg_catalog.text[]),
    triage.occurred_at,
    client_pass.occurred_at,
    client_pass.reason_list,
    coalesce(client_pass.reason_codes, '{}'::pg_catalog.text[]),
    rejected.occurred_at,
    declined.occurred_at,
    exists (
        select 1 from app.outcome_events as hire_row
        where hire_row.role_id = unit.role_id and hire_row.stage = 'hired'
          and hire_row.superseded_by_event_id is null
          and hire_row.person_id is distinct from p_person_id)
      or exists (
        select 1 from app.candidacies as hired_row
        where hired_row.role_id = unit.role_id and hired_row.person_id <> p_person_id
          and hired_row.current_pipeline_state::text = 'hired'),
    case
      when exists (
        select 1 from current_events as event_row
        where event_row.role_id = unit.role_id and event_row.training_use = 'denied') then 'denied'
      when not exists (
        select 1 from current_events as event_row
        where event_row.role_id = unit.role_id and event_row.training_use <> 'allowed') then 'allowed'
      else 'unknown'
    end
  from units as unit
  join app.people as person_row on person_row.id = p_person_id
  join app.roles as role_row on role_row.id = unit.role_id
  left join app.candidacies as candidacy_row
    on candidacy_row.role_id = unit.role_id and candidacy_row.person_id = p_person_id
  left join lateral (
    select event_row.outcome, event_row.reason_codes, event_row.occurred_at
    from current_events as event_row
    where event_row.role_id = unit.role_id and event_row.stage = 'triage_closed'
    order by event_row.occurred_at desc, event_row.id desc
    limit 1
  ) as triage on true
  left join lateral (
    select event_row.occurred_at, event_row.reason_list, event_row.reason_codes
    from current_events as event_row
    where event_row.role_id = unit.role_id and event_row.stage = 'client_decided'
      and event_row.outcome = 'passed'
    order by event_row.occurred_at desc, event_row.id desc
    limit 1
  ) as client_pass on true
  left join lateral (
    select event_row.occurred_at
    from current_events as event_row
    where event_row.role_id = unit.role_id and event_row.stage = 'rejected_by_client'
    order by event_row.occurred_at desc, event_row.id desc
    limit 1
  ) as rejected on true
  left join lateral (
    select event_row.occurred_at
    from current_events as event_row
    where event_row.role_id = unit.role_id and event_row.stage = 'offer_declined'
    order by event_row.occurred_at desc, event_row.id desc
    limit 1
  ) as declined on true
  order by role_row.id
$function$;

-- An entry as the list doors return it, for a Member or the worker: the origin Company and Role are shown
-- here, never in a match for another client's Role. Dates are UTC.
create function private.talent_pool_entry_json(p_entry app.talent_pool_entries)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'entryId', p_entry.id,
    'personId', p_entry.person_id,
    'kind', p_entry.kind,
    'status', p_entry.status,
    'closedReason', p_entry.closed_reason,
    'furthestStage', p_entry.furthest_stage,
    'endedBy', p_entry.ended_by,
    'endedOn', pg_catalog.to_char(p_entry.ended_at at time zone 'UTC', 'YYYY-MM-DD'),
    'endedReasonList', p_entry.ended_reason_list,
    'endedReasonCodes', private.talent_pool_grouped_codes(p_entry.ended_reason_codes),
    'originRoleId', p_entry.origin_role_id,
    'originCompanyId', p_entry.origin_company_id,
    'originRoleFilled', p_entry.origin_role_filled,
    'originTrainingUse', p_entry.origin_training_use,
    'originKind', case when p_entry.origin_function_key is not null then
      pg_catalog.jsonb_build_object(
        'functionKey', p_entry.origin_function_key,
        'seniorityMin', p_entry.origin_seniority_min,
        'seniorityMax', p_entry.origin_seniority_max) end,
    'lastJob', case when p_entry.last_job_function_key is not null then
      pg_catalog.jsonb_build_object(
        'functionKey', p_entry.last_job_function_key,
        'seniorityMin', p_entry.last_job_seniority_min,
        'seniorityMax', p_entry.last_job_seniority_max) end,
    'revisitAfter', pg_catalog.to_char(p_entry.revisit_after, 'YYYY-MM-DD'),
    'enteredAt', p_entry.entered_at,
    'closedAt', p_entry.closed_at,
    'updatedAt', p_entry.updated_at)
$function$;

-- ---------------------------------------------------------------------------
-- 6. The match rules
-- ---------------------------------------------------------------------------

-- The people the pool offers for a Role, and why, with the counts of who was left out. Every rule lives here;
-- the doors only choose who may ask. The Role is not ready when it is archived, its client is not active, or
-- it has no recorded kind or the kind is other (PRO-768's app.talent_role_kinds); the application also
-- compares the kind with the live brief, because the record trails the brief by up to an hour.
--   candidates   open entries of the Role's function whose last job is within one level of its band, whose
--                person has a usable current snapshot, is not barred and whose origin unit is still in the
--                outcome record, and which pass the opt-in rule: the Role's own client always, any other
--                client only for a stored allowed stamp that the policy read now still allows
--   excluded     each candidate person once, by the first rule that holds: suppressed at the Role's client,
--                already in the Role (a candidacy or an autonomous result), works at the client, contacted
--                for any Role within the policy's days, an open not-now entry before its revisit date, or the
--                latest finished profile refresh found nothing since the profile was last fresh
--   one match    for each remaining person: the entry of the Role's own client first, then the furthest
--                stage, then the latest end, then the entry id
--   freshness    refresh_pending when a refresh is pending or dispatching or the entry's facts, the facts now
--                and the person's current snapshot are not one snapshot; else stale when the profile is
--                older than profile_refresh_stale_after_days; else fresh
-- A match names no client, no Role title and no person: only the person's id, the entry's, words, codes and
-- the origin Role's id when it is the asked Role's own client's. locationText, the person's location as the
-- profile states it, is for the application's location rule and never goes further. At most p_limit matches,
-- ordered by furthest stage, second in line before not now, latest end, person id; counts are of everyone
-- scanned. At most scan_ceiling (1000) people are scanned, in that same order of their best entry, by columns
-- alone before any other table is read; truncatedCount is how many people beyond them were not scanned, 0
-- when the whole function and band was.
create function private.role_pool_matches_json(p_role_id uuid, p_limit integer)
returns table (outcome text, matches_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_scope record;
  policy_record app.talent_intelligence_policy_versions%rowtype;
  asked_at constant timestamptz := pg_catalog.transaction_timestamp();
  scan_ceiling constant integer := 1000;
  asked_on date;
  recent_since timestamptz;
  stale_before timestamptz;
  answer jsonb;
begin
  if p_role_id is null or p_limit is null or p_limit not between 1 and 200 then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  select role_row.id as role_id, role_row.company_id as company_id, role_row.status::text as role_status,
    company_row.status::text as company_status, kind_row.function_key as function_key,
    kind_row.seniority_min as seniority_min, kind_row.seniority_max as seniority_max
  into role_scope
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  left join app.talent_role_kinds as kind_row on kind_row.role_id = role_row.id
  where role_row.id = p_role_id;
  if not found then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;
  if role_scope.role_status = 'archived' or role_scope.company_status <> 'active'
    or role_scope.function_key is null or role_scope.function_key = 'other'
  then
    return query select 'role_not_ready'::text, null::jsonb;
    return;
  end if;
  policy_record := private.current_talent_intelligence_policy();
  asked_on := (asked_at at time zone 'UTC')::date;
  recent_since := asked_at - pg_catalog.make_interval(days => policy_record.talent_pool_recent_contact_days);
  stale_before := asked_at - pg_catalog.make_interval(days => policy_record.profile_refresh_stale_after_days);

  answer := (
    with shape_entries as materialized (
      select entry_row.*
      from app.talent_pool_entries as entry_row
      where entry_row.status = 'open'
        and entry_row.last_job_function_key = role_scope.function_key
        and private.talent_pool_seniority_fits(
          role_scope.seniority_min, role_scope.seniority_max,
          entry_row.last_job_seniority_min, entry_row.last_job_seniority_max)
    ),
    shape_people as (
      select distinct on (entry_row.person_id) entry_row.person_id,
        pg_catalog.array_position(
          array['cpl_approved', 'sent_to_client', 'client_approved', 'interviewed', 'reached_offer']::pg_catalog.text[],
          entry_row.furthest_stage) as stage_place,
        entry_row.kind,
        entry_row.ended_at
      from shape_entries as entry_row
      order by entry_row.person_id,
        (entry_row.origin_company_id = role_scope.company_id) desc,
        stage_place desc,
        entry_row.ended_at desc,
        entry_row.id
    ),
    scan_order as (
      select shape_person.person_id,
        pg_catalog.row_number() over (
          order by shape_person.stage_place desc,
            (shape_person.kind = 'second_in_line') desc,
            shape_person.ended_at desc,
            shape_person.person_id) as scan_place,
        pg_catalog.count(*) over () as shape_total
      from shape_people as shape_person
    ),
    scanned_people as materialized (
      select scan_row.person_id
      from scan_order as scan_row
      where scan_row.scan_place <= scan_ceiling
    ),
    usable_people as materialized (
      select scanned.person_id
      from scanned_people as scanned
      where exists (
          select 1
          from app.people as person_row
          join app.person_profile_snapshots as snapshot_row
            on snapshot_row.id = person_row.current_profile_snapshot_id
          where person_row.id = scanned.person_id and snapshot_row.profile_redacted_at is null)
        and private.talent_pool_person_barred_reason(scanned.person_id) is null
    ),
    candidate_entries as (
      select entry_row.*
      from shape_entries as entry_row
      join usable_people as usable on usable.person_id = entry_row.person_id
      where exists (
          select 1 from app.outcome_events as event_row
          where event_row.person_id = entry_row.person_id and event_row.role_id = entry_row.origin_role_id
            and event_row.superseded_by_event_id is null
            and event_row.stage in ('cpl_reviewed', 'triage_closed'))
        and case
          when entry_row.origin_company_id = role_scope.company_id then true
          when entry_row.origin_training_use = 'allowed' then
            private.talent_pool_origin_opted_in(entry_row.person_id, entry_row.origin_role_id)
          else false
        end
    ),
    screened_people as (
      select candidate.person_id,
        case
          when private.find_person_suppression(role_scope.company_id, candidate.person_id) is not null
            then 'suppressed'
          when exists (
              select 1 from app.candidacies as candidacy_row
              where candidacy_row.role_id = p_role_id and candidacy_row.person_id = candidate.person_id)
            or exists (
              select 1 from app.autonomous_sourcing_results as result_row
              where result_row.role_id = p_role_id and result_row.person_id = candidate.person_id)
            then 'alreadyInRole'
          when private.talent_pool_works_at_company(candidate.person_id, role_scope.company_id)
            then 'worksAtClient'
          when exists (
              select 1 from app.outcome_events as contact_row
              where contact_row.person_id = candidate.person_id and contact_row.stage = 'contacted'
                and contact_row.superseded_by_event_id is null
                and contact_row.occurred_at > recent_since)
            then 'recentlyContacted'
          when exists (
              select 1 from app.talent_pool_entries as revisit_row
              where revisit_row.person_id = candidate.person_id and revisit_row.status = 'open'
                and revisit_row.kind = 'not_now' and revisit_row.revisit_after > asked_on)
            then 'beforeRevisit'
        end as excluded_by
      from (select distinct kept_entry.person_id from candidate_entries as kept_entry) as candidate
    ),
    fresh_people as (
      select screened.person_id, private.person_profile_fresh_at(screened.person_id) as fresh_at
      from screened_people as screened
      where screened.excluded_by is null
    ),
    candidate_people as (
      select screened.person_id, fresh.fresh_at,
        coalesce(screened.excluded_by,
          case
            when exists (
                select 1
                from (
                  select refresh_row.outcome as latest_outcome, refresh_row.checked_at as latest_checked_at
                  from app.person_profile_refreshes as refresh_row
                  where refresh_row.person_id = screened.person_id and refresh_row.status = 'completed'
                  order by refresh_row.checked_at desc nulls last, refresh_row.id desc
                  limit 1
                ) as latest
                where latest.latest_outcome = 'not_found'
                  and latest.latest_checked_at > coalesce(fresh.fresh_at, '-infinity'::timestamptz))
              then 'notFound'
          end) as excluded_by
      from screened_people as screened
      left join fresh_people as fresh on fresh.person_id = screened.person_id
    ),
    best_entries as (
      select distinct on (entry_row.person_id) entry_row.*,
        (entry_row.origin_company_id = role_scope.company_id) as own_client,
        person_pick.fresh_at as fresh_at
      from candidate_entries as entry_row
      join candidate_people as person_pick
        on person_pick.person_id = entry_row.person_id and person_pick.excluded_by is null
      order by entry_row.person_id,
        (entry_row.origin_company_id = role_scope.company_id) desc,
        pg_catalog.array_position(
          array['cpl_approved', 'sent_to_client', 'client_approved', 'interviewed', 'reached_offer']::pg_catalog.text[],
          entry_row.furthest_stage) desc,
        entry_row.ended_at desc,
        entry_row.id
    ),
    match_rows as (
      select best.*,
        case
          when exists (
              select 1 from app.person_profile_refreshes as open_refresh
              where open_refresh.person_id = best.person_id
                and open_refresh.status in ('pending', 'dispatching'))
            or best.last_job_facts_snapshot_id is distinct from facts_row.profile_snapshot_id
            or facts_row.profile_snapshot_id is distinct from person_row.current_profile_snapshot_id
            then 'refresh_pending'
          when coalesce(best.fresh_at, '-infinity'::timestamptz) < stale_before then 'stale'
          else 'fresh'
        end as freshness,
        case when pg_catalog.jsonb_typeof(snapshot_row.profile_json -> 'location') = 'string'
          then pg_catalog.left(pg_catalog.btrim(snapshot_row.profile_json ->> 'location'), 300) end
          as location_text
      from best_entries as best
      join app.people as person_row on person_row.id = best.person_id
      left join app.person_career_facts as facts_row on facts_row.person_id = best.person_id
      left join app.person_profile_snapshots as snapshot_row
        on snapshot_row.id = person_row.current_profile_snapshot_id
        and snapshot_row.profile_redacted_at is null
    ),
    ranked as (
      select match_row.*,
        pg_catalog.row_number() over (
          order by pg_catalog.array_position(
              array['cpl_approved', 'sent_to_client', 'client_approved', 'interviewed', 'reached_offer']::pg_catalog.text[],
              match_row.furthest_stage) desc,
            (match_row.kind = 'second_in_line') desc,
            match_row.ended_at desc,
            match_row.person_id) as place
      from match_rows as match_row
    )
    select pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'roleKind', pg_catalog.jsonb_build_object(
        'functionKey', role_scope.function_key,
        'seniorityMin', role_scope.seniority_min,
        'seniorityMax', role_scope.seniority_max),
      'policyVersion', policy_record.version_number,
      'recentContactDays', policy_record.talent_pool_recent_contact_days,
      'staleAfterDays', policy_record.profile_refresh_stale_after_days,
      'candidateCount', (select pg_catalog.count(*) from candidate_people),
      'truncatedCount', (
        select greatest(pg_catalog.max(scan_row.shape_total) - scan_ceiling, 0)
        from scan_order as scan_row),
      'excluded', (
        select pg_catalog.jsonb_build_object(
          'suppressed', pg_catalog.count(*) filter (where pick.excluded_by = 'suppressed'),
          'alreadyInRole', pg_catalog.count(*) filter (where pick.excluded_by = 'alreadyInRole'),
          'worksAtClient', pg_catalog.count(*) filter (where pick.excluded_by = 'worksAtClient'),
          'recentlyContacted', pg_catalog.count(*) filter (where pick.excluded_by = 'recentlyContacted'),
          'beforeRevisit', pg_catalog.count(*) filter (where pick.excluded_by = 'beforeRevisit'),
          'notFound', pg_catalog.count(*) filter (where pick.excluded_by = 'notFound'))
        from candidate_people as pick),
      'matches', coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'personId', shown.person_id,
            'entryId', shown.id,
            'kind', shown.kind,
            'furthestStage', shown.furthest_stage,
            'endedBy', shown.ended_by,
            'endedOn', pg_catalog.to_char(shown.ended_at at time zone 'UTC', 'YYYY-MM'),
            'endedReasonList', shown.ended_reason_list,
            'endedReasonCodes', private.talent_pool_grouped_codes(shown.ended_reason_codes),
            'originRoleFilled', shown.origin_role_filled,
            'ownClient', shown.own_client,
            'originRoleId', case when shown.own_client then shown.origin_role_id end,
            'originKind', case when shown.origin_function_key is not null then
              pg_catalog.jsonb_build_object(
                'functionKey', shown.origin_function_key,
                'seniorityMin', shown.origin_seniority_min,
                'seniorityMax', shown.origin_seniority_max) end,
            'lastJob', pg_catalog.jsonb_build_object(
              'functionKey', shown.last_job_function_key,
              'seniorityMin', shown.last_job_seniority_min,
              'seniorityMax', shown.last_job_seniority_max),
            'freshness', shown.freshness,
            'profileFreshAt', shown.fresh_at,
            'locationText', shown.location_text)
          order by shown.place)
        from ranked as shown
        where shown.place <= p_limit), '[]'::pg_catalog.jsonb))
  );
  return query select 'loaded'::text, answer;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. The refresh door
-- ---------------------------------------------------------------------------

-- Keeps the entries current: one page of a pass that re-derives the entries of every person who has a current
-- CPL review or triage close in the outcome record, or an entry, in person id order. It is the only writer of
-- app.talent_pool_entries and app.talent_pool_refresh_state, and the only one that decides who enters.
-- For each person it reads, without a lock, the barring reason, the last known job, whether their profile is
-- usable and the facts of each of their units; each unit that decide_talent_pool_entry accepts is inserted or
-- brought up to date, and every other open entry of the person is closed (no_longer_eligible, or the barring
-- reason). An accepted unit whose ending the outcome record has not projected yet is skipped this pass and
-- counted as awaiting_record: its entry is left as it is. An entry changes only when a stored value differs,
-- so a second pass over unchanged data writes nothing; a closed entry that qualifies again reopens as the
-- same row and keeps entered_at. A person with no usable profile (none, a redacted one, or none fresh within
-- talent_pool_unusable_profile_days) or a barring reason has their entries written closed.
-- The state row is locked for update skip locked and the answer is busy when another run holds it. The page
-- takes p_limit people (1 to 1000) in id order after the stored cursor, found one at a time by index so the
-- window never reads the people table; a page that ends because no person is left completes the pass and
-- resets the cursor, a page that stops at p_limit leaves the cursor at its last person. The page is one
-- transaction of at most 1000 people. No provider call, no event, no candidacy and no contact.
-- Outcomes: refreshed, busy, invalid_request.
create function private.refresh_talent_pool_entries(p_limit integer)
returns table (
  outcome text,
  read_count integer,
  opened_count integer,
  updated_count integer,
  closed_count integer,
  unchanged_count integer,
  awaiting_record_count integer,
  page_full boolean,
  pass_complete boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  state_record app.talent_pool_refresh_state%rowtype;
  policy_record app.talent_intelligence_policy_versions%rowtype;
  now_at constant timestamptz := pg_catalog.transaction_timestamp();
  cursor_id uuid;
  next_id uuid;
  people_read integer := 0;
  opened integer := 0;
  updated integer := 0;
  closed integer := 0;
  unchanged integer := 0;
  awaiting integer := 0;
  closed_here integer;
  barred_reason text;
  usable boolean;
  job record;
  unit record;
  decision record;
  prior app.talent_pool_entries%rowtype;
  handled_roles uuid[];
  unit_ended_at timestamptz;
  unit_stage text;
  unit_list text;
  unit_codes text[];
  unit_revisit date;
  unit_status text;
  unit_closed_reason text;
  origin_kind record;
  zero_uuid constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  if p_limit is null or p_limit not between 1 and 1000 then
    return query select 'invalid_request'::text, 0, 0, 0, 0, 0, 0, false, false;
    return;
  end if;
  select state_row.* into state_record
  from app.talent_pool_refresh_state as state_row
  where state_row.singleton
  for update skip locked;
  if not found then
    return query select 'busy'::text, 0, 0, 0, 0, 0, 0, false, false;
    return;
  end if;
  policy_record := private.current_talent_intelligence_policy();
  cursor_id := state_record.after_person_id;
  if cursor_id is null then
    update app.talent_pool_refresh_state as state_row
    set pass_started_at = now_at, updated_at = now_at
    where state_row.singleton;
  end if;

  loop
    exit when people_read >= p_limit;
    select least(
      (select event_row.person_id
        from app.outcome_events as event_row
        where event_row.person_id > coalesce(cursor_id, zero_uuid)
          and event_row.superseded_by_event_id is null
          and event_row.stage in ('cpl_reviewed', 'triage_closed')
        order by event_row.person_id
        limit 1),
      (select pool_row.person_id
        from app.talent_pool_entries as pool_row
        where pool_row.person_id > coalesce(cursor_id, zero_uuid)
        order by pool_row.person_id
        limit 1)) into next_id;
    exit when next_id is null;
    cursor_id := next_id;
    people_read := people_read + 1;

    barred_reason := private.talent_pool_person_barred_reason(next_id);
    select job_row.* into job from private.talent_pool_last_known_job(next_id) as job_row;
    usable := exists (
        select 1
        from app.people as person_row
        join app.person_profile_snapshots as snapshot_row
          on snapshot_row.id = person_row.current_profile_snapshot_id
        where person_row.id = next_id and snapshot_row.profile_redacted_at is null)
      and coalesce(private.person_profile_fresh_at(next_id), '-infinity'::timestamptz)
        >= now_at - pg_catalog.make_interval(days => policy_record.talent_pool_unusable_profile_days);
    handled_roles := '{}'::uuid[];

    for unit in select * from private.talent_pool_unit_facts(next_id) as unit_row loop
      select decided.* into decision
      from private.decide_talent_pool_entry(
        unit.candidacy_state, unit.cpl_approved, unit.cpl_rejected, unit.found_path,
        unit.role_archived, unit.triage_outcome, unit.triage_codes) as decided;
      if decision.kind is null then
        continue;
      end if;
      handled_roles := handled_roles || unit.origin_role_id;
      unit_ended_at := case decision.ended_by
        when 'not_now_reply' then unit.triage_at
        when 'client_passed' then unit.client_passed_at
        when 'rejected_by_client' then unit.rejected_by_client_at
        when 'offer_declined' then unit.offer_declined_at
        when 'role_closed' then unit.role_archived_at
      end;
      if unit_ended_at is null then
        awaiting := awaiting + 1;
        continue;
      end if;
      unit_stage := private.talent_pool_furthest_stage(
        unit.sent_to_client, unit.client_approved, unit.interviewed, unit.reached_offer);
      unit_list := case decision.ended_by
        when 'not_now_reply' then 'triage_not_interested_chips'
        when 'client_passed' then unit.client_pass_reason_list
      end;
      unit_codes := case decision.ended_by
        when 'not_now_reply' then unit.triage_codes
        when 'client_passed' then unit.client_pass_reason_codes
        else '{}'::pg_catalog.text[]
      end;
      if unit_list is null then
        unit_codes := '{}'::pg_catalog.text[];
      end if;
      unit_revisit := case when decision.kind = 'not_now' then
        private.talent_pool_revisit_after(
          (unit_ended_at at time zone 'UTC')::date, policy_record.talent_pool_not_now_revisit_months) end;
      unit_status := case when barred_reason is not null or not usable then 'closed' else 'open' end;
      unit_closed_reason := case
        when barred_reason is not null then barred_reason
        when not usable then 'no_usable_profile'
      end;
      select kind_row.function_key, kind_row.seniority_min, kind_row.seniority_max into origin_kind
      from app.talent_role_kinds as kind_row
      where kind_row.role_id = unit.origin_role_id;

      select pool_row.* into prior
      from app.talent_pool_entries as pool_row
      where pool_row.person_id = next_id and pool_row.origin_role_id = unit.origin_role_id
      for update;
      if not found then
        insert into app.talent_pool_entries (
          person_id, origin_role_id, origin_company_id, origin_candidacy_id, rule_version, kind,
          furthest_stage, ended_by, ended_at, ended_reason_list, ended_reason_codes, origin_role_filled,
          origin_training_use, origin_function_key, origin_seniority_min, origin_seniority_max,
          last_job_function_key, last_job_seniority_min, last_job_seniority_max,
          last_job_facts_snapshot_id, revisit_after, status, closed_reason, closed_at)
        values (
          next_id, unit.origin_role_id, unit.origin_company_id, unit.origin_candidacy_id, 1,
          decision.kind, unit_stage, decision.ended_by, unit_ended_at, unit_list, unit_codes,
          unit.origin_role_filled, unit.origin_training_use, origin_kind.function_key,
          origin_kind.seniority_min, origin_kind.seniority_max, job.function_key, job.seniority_min,
          job.seniority_max, job.facts_snapshot_id, unit_revisit, unit_status, unit_closed_reason,
          case when unit_status = 'closed' then now_at end);
        if unit_status = 'open' then
          opened := opened + 1;
        else
          closed := closed + 1;
        end if;
      elsif (
        prior.origin_company_id, prior.origin_candidacy_id, prior.kind, prior.furthest_stage,
        prior.ended_by, prior.ended_at, prior.ended_reason_list, prior.ended_reason_codes,
        prior.origin_role_filled, prior.origin_training_use, prior.origin_function_key,
        prior.origin_seniority_min, prior.origin_seniority_max, prior.last_job_function_key,
        prior.last_job_seniority_min, prior.last_job_seniority_max, prior.last_job_facts_snapshot_id,
        prior.revisit_after, prior.status, prior.closed_reason
      ) is not distinct from (
        unit.origin_company_id, unit.origin_candidacy_id, decision.kind, unit_stage,
        decision.ended_by, unit_ended_at, unit_list, unit_codes,
        unit.origin_role_filled, unit.origin_training_use, origin_kind.function_key,
        origin_kind.seniority_min, origin_kind.seniority_max, job.function_key,
        job.seniority_min, job.seniority_max, job.facts_snapshot_id,
        unit_revisit, unit_status, unit_closed_reason
      ) then
        unchanged := unchanged + 1;
      else
        update app.talent_pool_entries as pool_row
        set origin_company_id = unit.origin_company_id,
          origin_candidacy_id = unit.origin_candidacy_id,
          kind = decision.kind,
          furthest_stage = unit_stage,
          ended_by = decision.ended_by,
          ended_at = unit_ended_at,
          ended_reason_list = unit_list,
          ended_reason_codes = unit_codes,
          origin_role_filled = unit.origin_role_filled,
          origin_training_use = unit.origin_training_use,
          origin_function_key = origin_kind.function_key,
          origin_seniority_min = origin_kind.seniority_min,
          origin_seniority_max = origin_kind.seniority_max,
          last_job_function_key = job.function_key,
          last_job_seniority_min = job.seniority_min,
          last_job_seniority_max = job.seniority_max,
          last_job_facts_snapshot_id = job.facts_snapshot_id,
          revisit_after = unit_revisit,
          status = unit_status,
          closed_reason = unit_closed_reason,
          closed_at = case
            when unit_status = 'open' then null
            when prior.status = 'closed' then prior.closed_at
            else now_at
          end,
          updated_at = now_at
        where pool_row.id = prior.id;
        if prior.status = 'open' and unit_status = 'closed' then
          closed := closed + 1;
        elsif prior.status = 'closed' and unit_status = 'open' then
          opened := opened + 1;
        else
          updated := updated + 1;
        end if;
      end if;
    end loop;

    update app.talent_pool_entries as pool_row
    set status = 'closed',
      closed_reason = coalesce(barred_reason, 'no_longer_eligible'),
      closed_at = now_at,
      updated_at = now_at
    where pool_row.person_id = next_id and pool_row.status = 'open'
      and not (pool_row.origin_role_id = any (handled_roles));
    get diagnostics closed_here = row_count;
    closed := closed + closed_here;
  end loop;

  if next_id is null then
    update app.talent_pool_refresh_state as state_row
    set after_person_id = null, last_pass_completed_at = now_at,
      passes_completed = state_row.passes_completed + 1, updated_at = now_at
    where state_row.singleton;
  else
    update app.talent_pool_refresh_state as state_row
    set after_person_id = cursor_id, updated_at = now_at
    where state_row.singleton;
  end if;
  return query select 'refreshed'::text, people_read, opened, updated, closed, unchanged, awaiting,
    next_id is not null, next_id is null;
end
$function$;

-- ---------------------------------------------------------------------------
-- 8. Read doors
-- ---------------------------------------------------------------------------

-- A page of entries by id, for the list screens and the worker: status open, closed or all, one kind or both,
-- one person or all, up to p_limit (1 to 200) after a cursor. An open entry whose person is barred now, or
-- whose origin unit has left the outcome record, is not listed, so an erasure or a complaint hides the row
-- before the refresh pass has closed it. nextAfterEntryId is the cursor of the next page, null on the last.
-- Shows the origin Company and Role, because only Members and the worker read it. Takes no lock.
create function private.talent_pool_page_json(
  p_status text,
  p_kind text,
  p_person_id uuid,
  p_after_entry_id uuid,
  p_limit integer
)
returns table (outcome text, entries_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  answer jsonb;
begin
  if p_status is null or p_status not in ('open', 'closed', 'all')
    or (p_kind is not null and p_kind not in ('second_in_line', 'not_now'))
    or p_limit is null or p_limit not between 1 and 200
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  answer := (
    with page as (
      select entry_row.*
      from app.talent_pool_entries as entry_row
      where entry_row.id > coalesce(p_after_entry_id, '00000000-0000-0000-0000-000000000000'::uuid)
        and (p_status = 'all' or entry_row.status = p_status)
        and (p_kind is null or entry_row.kind = p_kind)
        and (p_person_id is null or entry_row.person_id = p_person_id)
        and (entry_row.status = 'closed'
          or private.talent_pool_entry_is_live(entry_row.person_id, entry_row.origin_role_id))
      order by entry_row.id
      limit p_limit + 1
    ),
    shown as (
      select page_row.id,
        pg_catalog.row_number() over (order by page_row.id) as place
      from page as page_row
    )
    select pg_catalog.jsonb_build_object(
      'entries', coalesce((
        select pg_catalog.jsonb_agg(private.talent_pool_entry_json(full_row) order by full_row.id)
        from shown as shown_row
        join app.talent_pool_entries as full_row on full_row.id = shown_row.id
        where shown_row.place <= p_limit), '[]'::pg_catalog.jsonb),
      'nextAfterEntryId', (
        select shown_row.id from shown as shown_row where shown_row.place = p_limit
          and exists (select 1 from shown as more_row where more_row.place = p_limit + 1)))
  );
  return query select 'loaded'::text, answer;
end
$function$;

create function private.load_role_pool_matches(p_role_id uuid, p_limit integer)
returns table (outcome text, matches_json jsonb)
language sql
stable
security definer
set search_path = ''
as $function$
  select matches.outcome, matches.matches_json
  from private.role_pool_matches_json(p_role_id, p_limit) as matches
$function$;

create function private.load_talent_pool(
  p_status text,
  p_kind text,
  p_person_id uuid,
  p_after_entry_id uuid,
  p_limit integer
)
returns table (outcome text, entries_json jsonb)
language sql
stable
security definer
set search_path = ''
as $function$
  select page.outcome, page.entries_json
  from private.talent_pool_page_json(p_status, p_kind, p_person_id, p_after_entry_id, p_limit) as page
$function$;

-- ---------------------------------------------------------------------------
-- 9. Web doors
-- ---------------------------------------------------------------------------

create function private.load_role_pool_matches_for_member(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_limit integer
)
returns table (outcome text, matches_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  return query
  select matches.outcome, matches.matches_json
  from private.role_pool_matches_json(p_role_id, p_limit) as matches;
end
$function$;

create function private.load_talent_pool_for_member(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_status text,
  p_kind text,
  p_person_id uuid,
  p_after_entry_id uuid,
  p_limit integer
)
returns table (outcome text, entries_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  return query
  select page.outcome, page.entries_json
  from private.talent_pool_page_json(p_status, p_kind, p_person_id, p_after_entry_id, p_limit) as page;
end
$function$;

-- ---------------------------------------------------------------------------
-- 10. Redaction leaves the profile of a person with an open entry
-- ---------------------------------------------------------------------------

-- A person's current snapshot can come from a later filtered or unreviewed-reject result for another Role,
-- and neither rule held people.current_profile_snapshot_id, so the snapshot, and with it the career facts the
-- pool reads (the facts follow a snapshot's redaction), could be blanked 30 days later. Both rules now hold
-- the current snapshot of a person with an open entry. The live body is the one 20261120005345 patched; the
-- new clause follows the autonomous result hold, and its anchor is checked once.
do $patch$
declare
  definition text;
  marker constant text := $old$      and not exists (
        select 1 from app.autonomous_sourcing_results as autonomous_result
        where autonomous_result.profile_snapshot_id = snapshot.id
      )$old$;
  replacement constant text := $new$      and not exists (
        select 1 from app.autonomous_sourcing_results as autonomous_result
        where autonomous_result.profile_snapshot_id = snapshot.id
      )
      and not exists (
        select 1
        from app.person_profile_snapshots as pool_snapshot
        join app.talent_pool_entries as pool_entry
          on pool_entry.person_id = pool_snapshot.person_id and pool_entry.status = 'open'
        join app.people as pool_person
          on pool_person.id = pool_snapshot.person_id
          and pool_person.current_profile_snapshot_id = pool_snapshot.id
        where pool_snapshot.id = snapshot.id
      )$new$;
begin
  select pg_catalog.pg_get_functiondef(
    'private.redact_expired_filtered_profile_snapshots(integer,timestamp with time zone)'::pg_catalog.regprocedure
  ) into strict definition;
  if pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  ) <> pg_catalog.length(marker) then
    raise exception 'Unexpected redact_expired_filtered_profile_snapshots autonomous result hold';
  end if;
  execute pg_catalog.replace(definition, marker, replacement);
end
$patch$;

comment on function private.redact_expired_filtered_profile_snapshots(integer, timestamptz) is
  'S1 (PRO-300, PRO-350, PRO-634, PRO-769): redacts a filtered-only person profile snapshot 30 days after the newest filtered sourcing_run_results row that referenced it -- never one an eligible result, a candidate evaluation, a candidacy, a person highlight or an autonomous sourcing result still references, never the current snapshot of a person with an open talent pool entry, and never one a calibration sample still retains (app.sourcing_label_samples.retain_until after p_now). Bounded batch, for update skip locked.';

-- The body is the one 20261121181806 wrote, with the same hold added to its last condition.
create or replace function private.autonomous_sourcing_expired_reject_snapshots(
  p_now timestamptz
)
returns table (snapshot_id uuid, newest_judged_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $function$
  select candidate.snapshot_id, pg_catalog.max(candidate.judged_at)
  from (
    select result_row.profile_snapshot_id as snapshot_id,
      result_row.status,
      (select pg_catalog.max(judgement_row.created_at)
        from app.autonomous_sourcing_judgements as judgement_row
        where judgement_row.result_id = result_row.id
          and judgement_row.status = 'judged') as judged_at
    from app.autonomous_sourcing_results as result_row
    join app.person_profile_snapshots as snapshot_row
      on snapshot_row.id = result_row.profile_snapshot_id
      and snapshot_row.profile_redacted_at is null
  ) as candidate
  group by candidate.snapshot_id
  having pg_catalog.bool_and(
      candidate.status = 'hidden'
      and candidate.judged_at is not null
      and candidate.judged_at <= p_now - interval '30 days')
    and not exists (
      select 1 from app.candidate_evaluations as evaluation
      where evaluation.profile_snapshot_id = candidate.snapshot_id)
    and not exists (
      select 1 from app.candidacies as candidacy
      where candidacy.current_profile_snapshot_id = candidate.snapshot_id)
    and not exists (
      select 1 from app.person_highlights as highlight
      where highlight.person_profile_snapshot_id = candidate.snapshot_id)
    and not exists (
      select 1 from app.sourcing_label_samples as sample
      where sample.profile_snapshot_id = candidate.snapshot_id
        and sample.retain_until > p_now)
    and not exists (
      select 1 from app.sourcing_run_results as run_result
      where run_result.profile_snapshot_id = candidate.snapshot_id
        and (run_result.eligibility <> 'filtered'
          or run_result.created_at > p_now - interval '30 days'))
    and not exists (
      select 1
      from app.person_profile_snapshots as pool_snapshot
      join app.talent_pool_entries as pool_entry
        on pool_entry.person_id = pool_snapshot.person_id and pool_entry.status = 'open'
      join app.people as pool_person
        on pool_person.id = pool_snapshot.person_id
        and pool_person.current_profile_snapshot_id = pool_snapshot.id
      where pool_snapshot.id = candidate.snapshot_id);
$function$;

comment on function private.autonomous_sourcing_expired_reject_snapshots(timestamp with time zone) is
  'PRO-645, PRO-769. The person profile snapshots an unreviewed autonomous judge rejection can be blanked from now: every autonomous result referencing the snapshot is hidden and was judged no at least 30 days before p_now, and no evaluation, candidacy, highlight, retained calibration sample, sourcing result that is not a filtered one 30 days old, or open talent pool entry of the snapshot''s person (whose current snapshot it is) holds it. With the newest judgement time, for oldest-first order. A helper; granted to no runtime role.';

-- ---------------------------------------------------------------------------
-- 11. Comments, revokes and grants
-- ---------------------------------------------------------------------------

comment on function private.talent_pool_furthest_stage(boolean, boolean, boolean, boolean) is
  'PRO-769. The furthest stage a unit reached: reached_offer, interviewed, client_approved, sent_to_client or cpl_approved, the highest flag set. The domain''s talentPoolFurthestStage is the same rule. Helper, granted to no runtime.';
comment on function private.decide_talent_pool_entry(text, boolean, boolean, text, boolean, text, text[]) is
  'PRO-769. The entry decision of one person and Role, first rule wins: no candidacy, hired, not approved by the CPL (or rejected for this Role), not found by a search, not now (a not-interested reply whose every chip is a timing chip), another reply close, a client pass, a client rejection or a declined offer, a Role archived while the candidacy was in play, else still in progress. One row: the kind and ended_by of an entry, or the code of why there is none. The domain''s decideTalentPoolEntry is the same table. Helper, granted to no runtime.';
comment on function private.talent_pool_revisit_after(date, integer) is
  'PRO-769. A date plus whole months, clamped to the end of a shorter month. The domain''s talentPoolRevisitAfter is the same rule. Helper, granted to no runtime.';
comment on function private.talent_pool_seniority_fits(text, text, text, text) is
  'PRO-769. Whether a person''s seniority range is within one level of a Role''s band on the Role Brain ladder; false, never null, when a level is not on the ladder. The domain''s talentPoolSeniorityFits is the same rule. Helper, granted to no runtime.';
comment on function private.talent_pool_grouped_codes(text[]) is
  'PRO-769. Reason codes as a JSON array of words, in order of first appearance, a code that names a Role Brain item counted as role_brain_item. Helper, granted to no runtime.';
comment on function private.talent_pool_person_barred_reason(uuid) is
  'PRO-769. Why a person is barred from the talent pool: merged, hired (a current hired event or a hired candidacy) or complaint (an active complaint suppression at any client, matched as private.find_person_suppression matches without the client filter); null otherwise. Every reader goes through it; the erasure and objection work recreates it to add its exclusion first. Helper, granted to no runtime.';
comment on function private.talent_pool_last_known_job(uuid) is
  'PRO-769. The person''s last known job from their built career facts: the stint at the current ordinal, else the one that ended last, then the lowest ordinal, with the snapshot the facts were built from. No row without built facts or a stint. Helper, granted to no runtime.';
comment on function private.talent_pool_works_at_company(uuid, uuid) is
  'PRO-769. Whether a current stint of the person is at the client: the stint''s employer domain is the client''s domain key, its employer name has the client''s name key, or its linked tracked company holds the client''s domain. Helper, granted to no runtime.';
comment on function private.talent_pool_origin_opted_in(uuid, uuid) is
  'PRO-769. The opt-in rule at read time: true when the origin unit has current outcome events and every one of them was allowed when it happened by the policy in force then, read now. False with none. Helper, granted to no runtime.';
comment on function private.talent_pool_entry_is_live(uuid, uuid) is
  'PRO-769. Whether an open entry may be returned now: the origin unit still has a current CPL review or triage close attached to the person in the outcome record, and the person is not barred. The list door asks it for each entry; the match read asks the two halves apart, the bar once for each person and the unit for each of their entries. Helper, granted to no runtime.';
comment on function private.talent_pool_unit_facts(uuid) is
  'PRO-769. For each Role in which the person has a current CPL review or triage close, in Role id order: the candidacy state, the CPL decision, how the person was found, whether the Role is archived and when, how far the person got, the latest triage close and client pass with their codes and times, the times of a client rejection and a declined offer, whether another person was hired for the Role and the training-use stamp of the unit. Reads only. Helper, granted to no runtime.';
comment on function private.talent_pool_entry_json(app.talent_pool_entries) is
  'PRO-769. An entry as the list doors return it, with the origin Company and Role. Helper, granted to no runtime.';
comment on function private.role_pool_matches_json(uuid, integer) is
  'PRO-769. The people the pool offers for a Role and the counts of who was left out, with every rule of the pool in one place; 1 to 200 matches, never another client''s id, name or Role. Scans at most 1000 people of the Role''s function and band, best entry first, and reports the rest as truncatedCount; each check runs once for a scanned person. Outcomes: loaded, role_not_found, role_not_ready (archived Role, inactive client, no recorded kind or kind other), invalid_request. Helper, granted to no runtime.';
comment on function private.talent_pool_page_json(text, text, uuid, uuid, integer) is
  'PRO-769. A page of 1 to 200 entries by id for a status, a kind and a person, open entries only while their person is not barred and their origin unit is in the outcome record. Outcomes: loaded, invalid_request. Helper, granted to no runtime.';
comment on function private.refresh_talent_pool_entries(integer) is
  'PRO-769. Worker only. One page of 1 to 1000 people of the pass that re-derives every entry of the talent pool from the outcome record, the candidacy and the Role, resuming after the stored cursor; the only writer of the pool''s tables. Opens, updates, reopens and closes entries, leaving an entry as it is when its ending is not projected yet. Counts the people read and the entries opened, updated, closed and unchanged, the units awaiting the outcome record, whether the page filled and whether the pass completed. Locks the state row for update skip locked. Outcomes: refreshed, busy, invalid_request.';
comment on function private.load_role_pool_matches(uuid, integer) is
  'PRO-769. Worker only. The pool''s matches for a Role, one per person, after every exclusion, each with structured reason parts, a freshness state and the person''s location text for the application''s location rule; the client is the Role''s. Takes no lock and writes nothing. Outcomes: loaded, role_not_found, role_not_ready, invalid_request.';
comment on function private.load_talent_pool(text, text, uuid, uuid, integer) is
  'PRO-769. Worker only. A page of pool entries with their origin Company and Role. Takes no lock and writes nothing. Outcomes: loaded, invalid_request.';
comment on function private.load_role_pool_matches_for_member(uuid, uuid, uuid, integer) is
  'PRO-769. Web only. What load_role_pool_matches answers, for an active Member. Outcomes: loaded, role_not_found, role_not_ready, invalid_request, actor_forbidden.';
comment on function private.load_talent_pool_for_member(uuid, uuid, text, text, uuid, uuid, integer) is
  'PRO-769. Web only. What load_talent_pool answers, for an active Member. Outcomes: loaded, invalid_request, actor_forbidden.';

revoke all privileges on function
  private.talent_pool_furthest_stage(boolean, boolean, boolean, boolean),
  private.decide_talent_pool_entry(text, boolean, boolean, text, boolean, text, text[]),
  private.talent_pool_revisit_after(date, integer),
  private.talent_pool_seniority_fits(text, text, text, text),
  private.talent_pool_grouped_codes(text[]),
  private.talent_pool_person_barred_reason(uuid),
  private.talent_pool_last_known_job(uuid),
  private.talent_pool_works_at_company(uuid, uuid),
  private.talent_pool_origin_opted_in(uuid, uuid),
  private.talent_pool_entry_is_live(uuid, uuid),
  private.talent_pool_unit_facts(uuid),
  private.talent_pool_entry_json(app.talent_pool_entries),
  private.role_pool_matches_json(uuid, integer),
  private.talent_pool_page_json(text, text, uuid, uuid, integer),
  private.refresh_talent_pool_entries(integer),
  private.load_role_pool_matches(uuid, integer),
  private.load_talent_pool(text, text, uuid, uuid, integer),
  private.load_role_pool_matches_for_member(uuid, uuid, uuid, integer),
  private.load_talent_pool_for_member(uuid, uuid, text, text, uuid, uuid, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup, provena_dataset_reader;

grant execute on function
  private.load_role_pool_matches_for_member(uuid, uuid, uuid, integer),
  private.load_talent_pool_for_member(uuid, uuid, text, text, uuid, uuid, integer)
to provena_web;

grant execute on function
  private.refresh_talent_pool_entries(integer),
  private.load_role_pool_matches(uuid, integer),
  private.load_talent_pool(text, text, uuid, uuid, integer)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 12. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  function_signature record;
  role_name text;
  table_name text;
begin
  foreach table_name in array array['talent_pool_entries', 'talent_pool_refresh_state'] loop
    if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
        where class_row.oid = pg_catalog.to_regclass('app.' || table_name))
      or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = pg_catalog.to_regclass('app.' || table_name)
          and policy_row.polname = 'backup_select') <> 1
      or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = pg_catalog.to_regclass('app.' || table_name)) <> 1
    then
      raise exception 'A talent pool table lacks row-level security: %', table_name;
    end if;
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_dataset_reader',
      'anon', 'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_table_privilege(
        role_name, 'app.' || table_name, 'SELECT,INSERT,UPDATE,DELETE')
      then
        raise exception 'A talent pool table is open to a runtime: % for %', table_name, role_name;
      end if;
    end loop;
  end loop;

  if (select pg_catalog.count(*) from app.talent_pool_refresh_state) <> 1
    or (select pg_catalog.count(*) from private.talent_intelligence_policy_limits()) <> 56
    or not exists (
      select 1 from app.talent_intelligence_policy_versions as policy_row
      where policy_row.version_number = 1
        and policy_row.talent_pool_not_now_revisit_months = 6
        and policy_row.talent_pool_recent_contact_days = 90
        and policy_row.talent_pool_unusable_profile_days = 730)
    or pg_catalog.to_regclass('app.talent_pool_entries_match_idx') is null
    or pg_catalog.to_regclass('app.company_suppressions_complaint_idx') is null
  then
    raise exception 'The talent pool objects are incomplete.';
  end if;

  if exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.contype = 'f'
      and (constraint_row.conrelid = 'app.talent_pool_entries'::pg_catalog.regclass
        or constraint_row.confrelid = 'app.talent_pool_entries'::pg_catalog.regclass)
  ) then
    raise exception 'A talent pool entry holds or is held by a foreign key.';
  end if;

  if pg_catalog.pg_get_functiondef(
      'private.redact_expired_filtered_profile_snapshots(integer,timestamp with time zone)'::pg_catalog.regprocedure)
      not like '%talent_pool_entries%'
    or pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_expired_reject_snapshots(timestamp with time zone)'::pg_catalog.regprocedure)
      not like '%talent_pool_entries%'
  then
    raise exception 'A redaction rule does not hold the talent pool''s snapshots.';
  end if;
  foreach role_name in array array[
    'provena_web', 'provena_release_operator', 'provena_dataset_reader',
    'anon', 'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
  ] loop
    if pg_catalog.has_function_privilege(
        role_name,
        'private.redact_expired_filtered_profile_snapshots(integer,timestamp with time zone)',
        'EXECUTE')
      or pg_catalog.has_function_privilege(
        role_name,
        'private.autonomous_sourcing_expired_reject_snapshots(timestamp with time zone)',
        'EXECUTE')
    then
      raise exception 'A redaction function is open to %', role_name;
    end if;
  end loop;

  for function_signature in
    select proc_row.oid::pg_catalog.regprocedure as signature,
      proc_row.proname::text as function_name,
      proc_row.proargnames as argument_names,
      proc_row.provolatile as volatility
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and (proc_row.proname like '%talent\_pool%' or proc_row.proname like '%role\_pool\_match%'
        or proc_row.proname = 'decide_talent_pool_entry')
  loop
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_backup',
      'provena_dataset_reader', 'anon', 'authenticated', 'service_role', 'authenticator',
      'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(role_name, function_signature.signature, 'EXECUTE') <> (
        (role_name = 'provena_web' and function_signature.function_name in (
          'load_role_pool_matches_for_member', 'load_talent_pool_for_member'))
        or (role_name = 'provena_worker' and function_signature.function_name in (
          'refresh_talent_pool_entries', 'load_role_pool_matches', 'load_talent_pool')))
      then
        raise exception 'A talent pool function grant is wrong: % for %',
          function_signature.signature, role_name;
      end if;
    end loop;
    if not exists (
      select 1 from pg_catalog.pg_proc as proc_row
      where proc_row.oid = function_signature.signature::pg_catalog.oid
        and proc_row.prosecdef
        and proc_row.proconfig = array['search_path=""']
    ) then
      raise exception 'A talent pool function is not a security definer: %',
        function_signature.signature;
    end if;
    if function_signature.function_name like 'load\_%'
      and function_signature.volatility <> 's'
    then
      raise exception 'A talent pool read door is not stable: %', function_signature.signature;
    end if;
    if function_signature.function_name = 'refresh_talent_pool_entries'
      and function_signature.volatility <> 'v'
    then
      raise exception 'The talent pool refresh door is not volatile.';
    end if;
    if function_signature.function_name like 'load\_%'
      and exists (
        select 1 from pg_catalog.unnest(function_signature.argument_names) as argument_row(name)
        where argument_row.name like '%company%')
    then
      raise exception 'A talent pool door takes a client: %', function_signature.signature;
    end if;
    if exists (
      select 1
      from pg_catalog.pg_proc as proc_row
      cross join lateral pg_catalog.unnest(
        proc_row.proargtypes::pg_catalog.oid[]) as argument_type(type_oid)
      join pg_catalog.pg_type as type_row on type_row.oid = argument_type.type_oid
      where proc_row.oid = function_signature.signature::pg_catalog.oid
        and type_row.typtype = 'e'
    ) then
      raise exception 'A talent pool function takes an enum: %', function_signature.signature;
    end if;
    if pg_catalog.char_length(function_signature.function_name) >= 63 then
      raise exception 'A talent pool function name is too long.';
    end if;
  end loop;

  if exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid in (
        'app.talent_intelligence_policy_versions'::pg_catalog.regclass,
        'app.talent_pool_entries'::pg_catalog.regclass,
        'app.talent_pool_refresh_state'::pg_catalog.regclass)
      and pg_catalog.char_length(constraint_row.conname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_class as class_row
    where class_row.relname in (
        'talent_pool_entries', 'talent_pool_refresh_state', 'talent_pool_entries_match_idx',
        'company_suppressions_complaint_idx')
      and pg_catalog.char_length(class_row.relname::text) >= 63
  ) then
    raise exception 'A talent pool identifier is too long.';
  end if;
end
$check$;

-- Additive: three defaulted policy columns, two tables and a partial index, nineteen functions and a hold in
-- two redaction functions. The refresh door is called only by the worker build of this release, which an
-- older worker never calls, so the ledger floor and the web minimum stay where the previous head left them
-- and the worker's minimum moves. The two Member doors have no caller yet. The settings document of the
-- policy gains three keys, so a deployed web build whose exact-key reader does not know them refuses it
-- until the web build of this release is deployed, the window the earlier policy migrations accepted.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130133907', '20261130133859', null);

reset search_path;
reset role;

commit;
