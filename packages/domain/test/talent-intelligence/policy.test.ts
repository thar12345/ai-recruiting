import { describe, expect, it } from "vitest";

import {
  checkTalentIntelligencePolicySettings,
  diffTalentIntelligencePolicy,
  findTalentIntelligencePolicySetting,
  talentIntelligencePolicyAppliesAt,
  talentIntelligencePolicyDefaults,
  talentIntelligencePolicyProblemCodes,
  talentIntelligencePolicyReasonMaximum,
  talentIntelligencePolicyRequestProblemCodes,
  talentIntelligencePolicySettingKeys,
  talentIntelligencePolicySettings,
  talentIntelligencePolicyUnits,
} from "../../src/index.js";

const defaults = talentIntelligencePolicyDefaults;

describe("talent intelligence policy catalogue", () => {
  it("lists the policy columns once each, in column order", () => {
    expect(talentIntelligencePolicySettingKeys).toEqual([
      "daily_cap_micro_usd",
      "reservation_timeout_minutes",
      "company_lookup_reserve_micro_usd",
      "peer_tracking_daily_limit",
      "manual_refresh_daily_limit",
      "manual_refresh_max_companies",
      "refresh_headcount_move_min_percent",
      "refresh_headcount_move_min_people",
      "refresh_openness_move_min_points",
      "market_leadership_arrival_fade_months",
      "market_tender_offer_fade_months",
      "company_enrichment_reserve_micro_usd",
      "crustdata_credit_price_micro_usd",
      "company_enrichment_daily_limit_micro_usd",
      "company_enrichment_not_found_retry_days",
      "market_recent_raise_months",
      "market_recent_raise_strength_level",
      "market_function_shrinking_months",
      "market_function_shrinking_min_decline_percent",
      "market_function_shrinking_high_decline_percent",
      "market_function_shrinking_min_team_headcount",
      "market_function_shrinking_min_gap_percent",
      "market_hiring_slowdown_average_months",
      "market_hiring_slowdown_min_drop_percent",
      "market_hiring_slowdown_min_average_open_jobs",
      "market_hiring_slowdown_strength_level",
      "market_enrichment_fresh_days",
      "company_as_of_headcount_tolerance_months",
      "company_early_joiner_headcount_under",
      "company_early_joiner_before_stage_rank",
      "tenure_baseline_min_company_stints",
      "tenure_baseline_min_size_band_stints",
      "tenure_baseline_max_age_years",
      "tenure_typical_from_percent",
      "tenure_longer_from_percent",
      "tenure_much_longer_from_percent",
      "profile_refresh_stale_after_days",
      "profile_refresh_min_interval_days",
      "profile_refresh_not_found_retry_days",
      "profile_refresh_reserve_micro_usd",
      "profile_refresh_daily_limit_micro_usd",
      "role_study_max_age_days",
      "role_study_sample_limit",
      "role_study_minimum_sample",
      "role_study_feeder_minimum_people",
      "role_study_title_minimum_people",
      "role_study_minimum_companies",
      "role_study_size_range_percent",
      "role_study_reserve_micro_usd_per_result",
      "role_study_daily_limit_micro_usd",
      "role_study_peer_tracking_count",
      "outcome_stats_window_months",
      "outcome_stats_minimum_sample",
      "talent_pool_not_now_revisit_months",
      "talent_pool_recent_contact_days",
      "talent_pool_unusable_profile_days",
      "role_target_list_limit",
      "role_target_named_weight",
      "role_target_study_share_weight",
      "role_target_openness_weight",
      "role_target_outcomes_weight",
      "role_target_early_joiner_weight",
      "role_target_openness_full_points",
      "role_target_openness_change_points",
      "role_target_industry_candidate_limit",
      "role_target_move_places",
      "role_target_hint_feeder_count",
    ]);
  });

  it("gives every setting a known unit, effect time and ticket", () => {
    for (const setting of talentIntelligencePolicySettings) {
      expect(talentIntelligencePolicyUnits).toContain(setting.unit);
      expect(talentIntelligencePolicyAppliesAt).toContain(setting.appliesAt);
      expect(setting.ticket).toMatch(/^PRO-[0-9]{3}$/u);
      expect(setting.minimum).toBeLessThanOrEqual(setting.default);
      expect(setting.default).toBeLessThanOrEqual(setting.maximum);
    }
  });

  it("starts at a $50 daily cap, a 30 minute timeout, a $0.007 lookup, 25 peers, 3 manual refreshes a day, 9 and 6 month fades, a $0.60 enrichment held at $0.30 a credit, a $40 daily enrichment share and a 90 day retry and the market data rules at a 6 month raise, a 15% team decline against a 5 point gap and a 50% hiring slowdown, read from data at most 62 days old, and a company as of a date read within 3 months, an early joiner under 50 people or before series C, and a tenure baseline of at least 10 stays at a company or 30 in a size band from the last 6 years, read as typical from 75%, longer from 125% and much longer from 200% of the usual stay, and a profile refresh of a profile older than 120 days, at most once in 30 days, 90 days after a person was not found, held at $0.60 under a $10 daily share, and a role study of at most 300 people, flagged thin under 30, that is repeated after 60 days, keeps a feeder of at least 3 people and a title of at least 3, compares at least 10 companies at 34 to 300 percent of the client's size, holds $0.009 for each person sampled under a $15 daily share tracks 5 feeders, and ranks at most 50 target companies by weights of 3000, 3000, 2000, 1500 and 500 points a full part, counting openness in full at 60 points and a change of 10 as material, drawing 100 industry companies, calling a move more than 5 places and hinting at 10 feeders", () => {
    expect(defaults).toEqual({
      daily_cap_micro_usd: 50_000_000,
      reservation_timeout_minutes: 30,
      company_lookup_reserve_micro_usd: 7_000,
      peer_tracking_daily_limit: 25,
      manual_refresh_daily_limit: 3,
      manual_refresh_max_companies: 500,
      refresh_headcount_move_min_percent: 10,
      refresh_headcount_move_min_people: 5,
      refresh_openness_move_min_points: 10,
      market_leadership_arrival_fade_months: 9,
      market_tender_offer_fade_months: 6,
      company_enrichment_reserve_micro_usd: 600_000,
      crustdata_credit_price_micro_usd: 300_000,
      company_enrichment_daily_limit_micro_usd: 40_000_000,
      company_enrichment_not_found_retry_days: 90,
      market_recent_raise_months: 6,
      market_recent_raise_strength_level: 2,
      market_function_shrinking_months: 6,
      market_function_shrinking_min_decline_percent: 15,
      market_function_shrinking_high_decline_percent: 30,
      market_function_shrinking_min_team_headcount: 10,
      market_function_shrinking_min_gap_percent: 5,
      market_hiring_slowdown_average_months: 6,
      market_hiring_slowdown_min_drop_percent: 50,
      market_hiring_slowdown_min_average_open_jobs: 10,
      market_hiring_slowdown_strength_level: 1,
      market_enrichment_fresh_days: 62,
      company_as_of_headcount_tolerance_months: 3,
      company_early_joiner_headcount_under: 50,
      company_early_joiner_before_stage_rank: 5,
      tenure_baseline_min_company_stints: 10,
      tenure_baseline_min_size_band_stints: 30,
      tenure_baseline_max_age_years: 6,
      tenure_typical_from_percent: 75,
      tenure_longer_from_percent: 125,
      tenure_much_longer_from_percent: 200,
      profile_refresh_stale_after_days: 120,
      profile_refresh_min_interval_days: 30,
      profile_refresh_not_found_retry_days: 90,
      profile_refresh_reserve_micro_usd: 600_000,
      profile_refresh_daily_limit_micro_usd: 10_000_000,
      role_study_max_age_days: 60,
      role_study_sample_limit: 300,
      role_study_minimum_sample: 30,
      role_study_feeder_minimum_people: 3,
      role_study_title_minimum_people: 3,
      role_study_minimum_companies: 10,
      role_study_size_range_percent: 300,
      role_study_reserve_micro_usd_per_result: 9_000,
      role_study_daily_limit_micro_usd: 15_000_000,
      role_study_peer_tracking_count: 5,
      outcome_stats_window_months: 18,
      outcome_stats_minimum_sample: 10,
      talent_pool_not_now_revisit_months: 6,
      talent_pool_recent_contact_days: 90,
      talent_pool_unusable_profile_days: 730,
      role_target_list_limit: 50,
      role_target_named_weight: 3000,
      role_target_study_share_weight: 3000,
      role_target_openness_weight: 2000,
      role_target_outcomes_weight: 1500,
      role_target_early_joiner_weight: 500,
      role_target_openness_full_points: 60,
      role_target_openness_change_points: 10,
      role_target_industry_candidate_limit: 100,
      role_target_move_places: 5,
      role_target_hint_feeder_count: 10,
    });
    expect(
      findTalentIntelligencePolicySetting("role_target_move_places"),
    ).toMatchObject({
      appliesAt: "next_read",
      minimum: 1,
      maximum: 50,
      unit: "places",
    });
    expect(
      findTalentIntelligencePolicySetting("daily_cap_micro_usd"),
    ).toMatchObject({
      minimum: 1_000_000,
      maximum: 500_000_000,
      appliesAt: "next_utc_day",
    });
    expect(findTalentIntelligencePolicySetting("nothing")).toBeUndefined();
  });

  it("keeps the reason limit the database holds", () => {
    expect(talentIntelligencePolicyReasonMaximum).toBe(1000);
  });

  it("names the malformed-request codes the save door answers with", () => {
    expect([...talentIntelligencePolicyRequestProblemCodes]).toEqual([
      "expected_version_invalid",
      "reason_invalid",
      "changes_invalid",
      "correlation_invalid",
    ]);
  });
});

describe("checkTalentIntelligencePolicySettings", () => {
  it("accepts the defaults", () => {
    expect(checkTalentIntelligencePolicySettings(defaults)).toEqual([]);
  });

  it("accepts both bounds of every setting", () => {
    for (const setting of talentIntelligencePolicySettings) {
      expect(
        checkTalentIntelligencePolicySettings({
          ...defaults,
          [setting.key]: setting.minimum,
        }),
      ).toEqual([]);
      expect(
        checkTalentIntelligencePolicySettings({
          ...defaults,
          [setting.key]: setting.maximum,
        }),
      ).toEqual([]);
    }
  });

  it("names a value below its minimum", () => {
    expect(
      checkTalentIntelligencePolicySettings({
        ...defaults,
        daily_cap_micro_usd: 999_999,
      }),
    ).toEqual([
      {
        setting: "daily_cap_micro_usd",
        code: "below_minimum",
        minimum: 1_000_000,
        maximum: 500_000_000,
      },
    ]);
  });

  it("names a value above its maximum", () => {
    expect(
      checkTalentIntelligencePolicySettings({
        ...defaults,
        reservation_timeout_minutes: 1441,
      }),
    ).toEqual([
      {
        setting: "reservation_timeout_minutes",
        code: "above_maximum",
        minimum: 5,
        maximum: 1440,
      },
    ]);
  });

  it.each([5.5, "50000000", null, Number.NaN, Number.MAX_SAFE_INTEGER + 2])(
    "names %s as not an integer",
    (value) => {
      expect(
        checkTalentIntelligencePolicySettings({
          ...defaults,
          daily_cap_micro_usd: value,
        }),
      ).toEqual([
        {
          setting: "daily_cap_micro_usd",
          code: "not_an_integer",
          minimum: 1_000_000,
          maximum: 500_000_000,
        },
      ]);
    },
  );

  it("names a missing setting only when the document must be complete", () => {
    expect(
      checkTalentIntelligencePolicySettings({ daily_cap_micro_usd: 1_000_000 }),
    ).toEqual(
      [
        "reservation_timeout_minutes",
        "company_lookup_reserve_micro_usd",
        "peer_tracking_daily_limit",
        "manual_refresh_daily_limit",
        "manual_refresh_max_companies",
        "refresh_headcount_move_min_percent",
        "refresh_headcount_move_min_people",
        "refresh_openness_move_min_points",
        "market_leadership_arrival_fade_months",
        "market_tender_offer_fade_months",
        "company_enrichment_reserve_micro_usd",
        "crustdata_credit_price_micro_usd",
        "company_enrichment_daily_limit_micro_usd",
        "company_enrichment_not_found_retry_days",
        "market_recent_raise_months",
        "market_recent_raise_strength_level",
        "market_function_shrinking_months",
        "market_function_shrinking_min_decline_percent",
        "market_function_shrinking_high_decline_percent",
        "market_function_shrinking_min_team_headcount",
        "market_function_shrinking_min_gap_percent",
        "market_hiring_slowdown_average_months",
        "market_hiring_slowdown_min_drop_percent",
        "market_hiring_slowdown_min_average_open_jobs",
        "market_hiring_slowdown_strength_level",
        "market_enrichment_fresh_days",
        "company_as_of_headcount_tolerance_months",
        "company_early_joiner_headcount_under",
        "company_early_joiner_before_stage_rank",
        "tenure_baseline_min_company_stints",
        "tenure_baseline_min_size_band_stints",
        "tenure_baseline_max_age_years",
        "tenure_typical_from_percent",
        "tenure_longer_from_percent",
        "tenure_much_longer_from_percent",
        "profile_refresh_stale_after_days",
        "profile_refresh_min_interval_days",
        "profile_refresh_not_found_retry_days",
        "profile_refresh_reserve_micro_usd",
        "profile_refresh_daily_limit_micro_usd",
        "role_study_max_age_days",
        "role_study_sample_limit",
        "role_study_minimum_sample",
        "role_study_feeder_minimum_people",
        "role_study_title_minimum_people",
        "role_study_minimum_companies",
        "role_study_size_range_percent",
        "role_study_reserve_micro_usd_per_result",
        "role_study_daily_limit_micro_usd",
        "role_study_peer_tracking_count",
        "outcome_stats_window_months",
        "outcome_stats_minimum_sample",
        "talent_pool_not_now_revisit_months",
        "talent_pool_recent_contact_days",
        "talent_pool_unusable_profile_days",
        "role_target_list_limit",
        "role_target_named_weight",
        "role_target_study_share_weight",
        "role_target_openness_weight",
        "role_target_outcomes_weight",
        "role_target_early_joiner_weight",
        "role_target_openness_full_points",
        "role_target_openness_change_points",
        "role_target_industry_candidate_limit",
        "role_target_move_places",
        "role_target_hint_feeder_count",
      ].map((setting) => ({
        setting,
        code: "missing_setting",
        minimum: null,
        maximum: null,
      })),
    );
    expect(
      checkTalentIntelligencePolicySettings(
        { daily_cap_micro_usd: 1_000_000 },
        { complete: false },
      ),
    ).toEqual([]);
  });

  it("names unknown keys in byte order after the known settings", () => {
    expect(
      checkTalentIntelligencePolicySettings({
        ...defaults,
        zeta: 1,
        alpha: 2,
      }).map((problem) => [problem.setting, problem.code]),
    ).toEqual([
      ["alpha", "unknown_setting"],
      ["zeta", "unknown_setting"],
    ]);
  });

  it.each([null, undefined, 3, "settings", [1]])(
    "refuses %s as a settings document",
    (value) => {
      expect(checkTalentIntelligencePolicySettings(value)).toEqual([
        {
          setting: "settings",
          code: "unknown_setting",
          minimum: null,
          maximum: null,
        },
      ]);
    },
  );

  it("uses only the codes the database names", () => {
    expect(talentIntelligencePolicyProblemCodes).toEqual([
      "unknown_setting",
      "missing_setting",
      "not_an_integer",
      "below_minimum",
      "above_maximum",
    ]);
  });
});

describe("diffTalentIntelligencePolicy", () => {
  it("is empty when the changes set the current values again", () => {
    const diff = diffTalentIntelligencePolicy(defaults, {
      daily_cap_micro_usd: 50_000_000,
      reservation_timeout_minutes: 30,
    });
    expect(diff.changedKeys).toEqual([]);
    expect(diff.settings).toEqual(defaults);
  });

  it("names the changed keys in catalogue order and lays them over the current settings", () => {
    const diff = diffTalentIntelligencePolicy(defaults, {
      reservation_timeout_minutes: 60,
      daily_cap_micro_usd: 25_000_000,
    });
    expect(diff.changedKeys).toEqual([
      "daily_cap_micro_usd",
      "reservation_timeout_minutes",
    ]);
    expect(diff.settings).toEqual({
      ...defaults,
      daily_cap_micro_usd: 25_000_000,
      reservation_timeout_minutes: 60,
    });
  });

  it("leaves settings the change does not name alone", () => {
    const diff = diffTalentIntelligencePolicy(defaults, {
      daily_cap_micro_usd: 1_000_000,
    });
    expect(diff.changedKeys).toEqual(["daily_cap_micro_usd"]);
    expect(diff.settings.reservation_timeout_minutes).toBe(30);
  });

  it("lists unknown keys last, in byte order", () => {
    const diff = diffTalentIntelligencePolicy(defaults, {
      zeta: 1,
      daily_cap_micro_usd: 1_000_000,
      alpha: 1,
    });
    expect(diff.changedKeys).toEqual(["daily_cap_micro_usd", "alpha", "zeta"]);
  });
});
