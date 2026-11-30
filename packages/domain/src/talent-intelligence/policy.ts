/**
 * The talent intelligence module's tuning numbers: what each setting is, its default and the limits a
 * Member may move it between. Every column of `app.talent_intelligence_policy_versions` that holds a
 * number the module reads has one entry, and the entry is the only place its default and limits are
 * written for TypeScript.
 *
 * The Member limits are the database's own: `private.talent_intelligence_policy_setting_problems`
 * holds the same table and refuses what this module refuses, with the same codes.
 * `scripts/database/talent-intelligence-policy-catalogue.test.ts` fails when a column, a default or a
 * bound differs from the entry here, or when a bound lies outside its column's own check.
 *
 * Money is in millionths of a US dollar. A limit is narrower than the column's check where one
 * mistyped number could otherwise authorise too much spend.
 */

/** When a new value starts to count. A day keeps the cap it opened with. */
export const talentIntelligencePolicyAppliesAt = [
  "next_utc_day",
  "next_reservation",
  "next_request",
  "next_read",
  "next_run",
] as const;
export type TalentIntelligencePolicyAppliesAt =
  (typeof talentIntelligencePolicyAppliesAt)[number];

export const talentIntelligencePolicyUnits = [
  "micro_usd",
  "minutes",
  "companies",
  "runs",
  "percent",
  "people",
  "points",
  "months",
  "days",
  "strength_level",
  "jobs",
  "stage_rank",
  "stints",
  "years",
  "places",
] as const;
export type TalentIntelligencePolicyUnit =
  (typeof talentIntelligencePolicyUnits)[number];

export type TalentIntelligencePolicySetting = Readonly<{
  key: string;
  kind: "integer";
  unit: TalentIntelligencePolicyUnit;
  default: number;
  minimum: number;
  maximum: number;
  appliesAt: TalentIntelligencePolicyAppliesAt;
  ticket: string;
}>;

const integer = (
  key: string,
  unit: TalentIntelligencePolicyUnit,
  defaultValue: number,
  minimum: number,
  maximum: number,
  appliesAt: TalentIntelligencePolicyAppliesAt,
  ticket: string,
): TalentIntelligencePolicySetting =>
  Object.freeze({
    key,
    kind: "integer",
    unit,
    default: defaultValue,
    minimum,
    maximum,
    appliesAt,
    ticket,
  });

/** One entry per policy column, in the table's column order. Later tickets append their own. */
export const talentIntelligencePolicySettings: readonly TalentIntelligencePolicySetting[] =
  Object.freeze([
    integer(
      "daily_cap_micro_usd",
      "micro_usd",
      50_000_000,
      1_000_000,
      500_000_000,
      "next_utc_day",
      "PRO-750",
    ),
    integer(
      "reservation_timeout_minutes",
      "minutes",
      30,
      5,
      1440,
      "next_reservation",
      "PRO-750",
    ),
    integer(
      "company_lookup_reserve_micro_usd",
      "micro_usd",
      7_000,
      1_000,
      100_000,
      "next_reservation",
      "PRO-752",
    ),
    integer(
      "peer_tracking_daily_limit",
      "companies",
      25,
      0,
      200,
      "next_request",
      "PRO-752",
    ),
    integer(
      "manual_refresh_daily_limit",
      "runs",
      3,
      0,
      10,
      "next_request",
      "PRO-753",
    ),
    integer(
      "manual_refresh_max_companies",
      "companies",
      500,
      1,
      2000,
      "next_request",
      "PRO-753",
    ),
    integer(
      "refresh_headcount_move_min_percent",
      "percent",
      10,
      1,
      100,
      "next_read",
      "PRO-753",
    ),
    integer(
      "refresh_headcount_move_min_people",
      "people",
      5,
      1,
      10_000,
      "next_read",
      "PRO-753",
    ),
    integer(
      "refresh_openness_move_min_points",
      "points",
      10,
      1,
      100,
      "next_read",
      "PRO-753",
    ),
    integer(
      "market_leadership_arrival_fade_months",
      "months",
      9,
      1,
      120,
      "next_read",
      "PRO-756",
    ),
    integer(
      "market_tender_offer_fade_months",
      "months",
      6,
      1,
      120,
      "next_read",
      "PRO-756",
    ),
    integer(
      "company_enrichment_reserve_micro_usd",
      "micro_usd",
      600_000,
      100_000,
      5_000_000,
      "next_reservation",
      "PRO-754",
    ),
    integer(
      "crustdata_credit_price_micro_usd",
      "micro_usd",
      300_000,
      10_000,
      2_000_000,
      "next_reservation",
      "PRO-754",
    ),
    integer(
      "company_enrichment_daily_limit_micro_usd",
      "micro_usd",
      40_000_000,
      0,
      500_000_000,
      "next_reservation",
      "PRO-754",
    ),
    integer(
      "company_enrichment_not_found_retry_days",
      "days",
      90,
      30,
      365,
      "next_run",
      "PRO-754",
    ),
    integer(
      "market_recent_raise_months",
      "months",
      6,
      1,
      36,
      "next_read",
      "PRO-755",
    ),
    integer(
      "market_recent_raise_strength_level",
      "strength_level",
      2,
      1,
      3,
      "next_read",
      "PRO-755",
    ),
    integer(
      "market_function_shrinking_months",
      "months",
      6,
      3,
      24,
      "next_read",
      "PRO-755",
    ),
    integer(
      "market_function_shrinking_min_decline_percent",
      "percent",
      15,
      1,
      100,
      "next_read",
      "PRO-755",
    ),
    integer(
      "market_function_shrinking_high_decline_percent",
      "percent",
      30,
      1,
      100,
      "next_read",
      "PRO-755",
    ),
    integer(
      "market_function_shrinking_min_team_headcount",
      "people",
      10,
      1,
      10_000,
      "next_read",
      "PRO-755",
    ),
    integer(
      "market_function_shrinking_min_gap_percent",
      "percent",
      5,
      1,
      100,
      "next_read",
      "PRO-755",
    ),
    integer(
      "market_hiring_slowdown_average_months",
      "months",
      6,
      3,
      12,
      "next_read",
      "PRO-755",
    ),
    integer(
      "market_hiring_slowdown_min_drop_percent",
      "percent",
      50,
      1,
      100,
      "next_read",
      "PRO-755",
    ),
    integer(
      "market_hiring_slowdown_min_average_open_jobs",
      "jobs",
      10,
      1,
      100_000,
      "next_read",
      "PRO-755",
    ),
    integer(
      "market_hiring_slowdown_strength_level",
      "strength_level",
      1,
      1,
      3,
      "next_read",
      "PRO-755",
    ),
    integer(
      "market_enrichment_fresh_days",
      "days",
      62,
      31,
      365,
      "next_read",
      "PRO-755",
    ),
    integer(
      "company_as_of_headcount_tolerance_months",
      "months",
      3,
      1,
      12,
      "next_read",
      "PRO-758",
    ),
    integer(
      "company_early_joiner_headcount_under",
      "people",
      50,
      2,
      100_000,
      "next_read",
      "PRO-758",
    ),
    integer(
      "company_early_joiner_before_stage_rank",
      "stage_rank",
      5,
      1,
      11,
      "next_read",
      "PRO-758",
    ),
    integer(
      "tenure_baseline_min_company_stints",
      "stints",
      10,
      10,
      1000,
      "next_run",
      "PRO-761",
    ),
    integer(
      "tenure_baseline_min_size_band_stints",
      "stints",
      30,
      10,
      10_000,
      "next_run",
      "PRO-761",
    ),
    integer(
      "tenure_baseline_max_age_years",
      "years",
      6,
      1,
      30,
      "next_run",
      "PRO-761",
    ),
    integer(
      "tenure_typical_from_percent",
      "percent",
      75,
      1,
      99,
      "next_read",
      "PRO-761",
    ),
    integer(
      "tenure_longer_from_percent",
      "percent",
      125,
      101,
      199,
      "next_read",
      "PRO-761",
    ),
    integer(
      "tenure_much_longer_from_percent",
      "percent",
      200,
      200,
      1000,
      "next_read",
      "PRO-761",
    ),
    integer(
      "profile_refresh_stale_after_days",
      "days",
      120,
      30,
      730,
      "next_run",
      "PRO-765",
    ),
    integer(
      "profile_refresh_min_interval_days",
      "days",
      30,
      7,
      365,
      "next_request",
      "PRO-765",
    ),
    integer(
      "profile_refresh_not_found_retry_days",
      "days",
      90,
      30,
      365,
      "next_request",
      "PRO-765",
    ),
    integer(
      "profile_refresh_reserve_micro_usd",
      "micro_usd",
      600_000,
      100_000,
      5_000_000,
      "next_reservation",
      "PRO-765",
    ),
    integer(
      "profile_refresh_daily_limit_micro_usd",
      "micro_usd",
      10_000_000,
      0,
      500_000_000,
      "next_reservation",
      "PRO-765",
    ),
    integer(
      "role_study_max_age_days",
      "days",
      60,
      7,
      365,
      "next_request",
      "PRO-760",
    ),
    integer(
      "role_study_sample_limit",
      "people",
      300,
      30,
      500,
      "next_run",
      "PRO-760",
    ),
    integer(
      "role_study_minimum_sample",
      "people",
      30,
      10,
      500,
      "next_run",
      "PRO-760",
    ),
    integer(
      "role_study_feeder_minimum_people",
      "people",
      3,
      3,
      50,
      "next_read",
      "PRO-760",
    ),
    integer(
      "role_study_title_minimum_people",
      "people",
      3,
      2,
      50,
      "next_run",
      "PRO-760",
    ),
    integer(
      "role_study_minimum_companies",
      "companies",
      10,
      1,
      50,
      "next_run",
      "PRO-760",
    ),
    integer(
      "role_study_size_range_percent",
      "percent",
      300,
      110,
      2_000,
      "next_run",
      "PRO-760",
    ),
    integer(
      "role_study_reserve_micro_usd_per_result",
      "micro_usd",
      9_000,
      1_000,
      100_000,
      "next_reservation",
      "PRO-760",
    ),
    integer(
      "role_study_daily_limit_micro_usd",
      "micro_usd",
      15_000_000,
      0,
      500_000_000,
      "next_reservation",
      "PRO-760",
    ),
    integer(
      "role_study_peer_tracking_count",
      "companies",
      5,
      0,
      25,
      "next_run",
      "PRO-760",
    ),
    integer(
      "outcome_stats_window_months",
      "months",
      18,
      3,
      60,
      "next_read",
      "PRO-768",
    ),
    integer(
      "outcome_stats_minimum_sample",
      "people",
      10,
      10,
      1_000,
      "next_read",
      "PRO-768",
    ),
    integer(
      "talent_pool_not_now_revisit_months",
      "months",
      6,
      1,
      36,
      "next_run",
      "PRO-769",
    ),
    integer(
      "talent_pool_recent_contact_days",
      "days",
      90,
      30,
      365,
      "next_read",
      "PRO-769",
    ),
    integer(
      "talent_pool_unusable_profile_days",
      "days",
      730,
      180,
      1_825,
      "next_run",
      "PRO-769",
    ),
    integer(
      "role_target_list_limit",
      "companies",
      50,
      5,
      200,
      "next_run",
      "PRO-762",
    ),
    integer(
      "role_target_named_weight",
      "points",
      3000,
      0,
      10_000,
      "next_run",
      "PRO-762",
    ),
    integer(
      "role_target_study_share_weight",
      "points",
      3000,
      0,
      10_000,
      "next_run",
      "PRO-762",
    ),
    integer(
      "role_target_openness_weight",
      "points",
      2000,
      0,
      10_000,
      "next_run",
      "PRO-762",
    ),
    integer(
      "role_target_outcomes_weight",
      "points",
      1500,
      0,
      10_000,
      "next_run",
      "PRO-762",
    ),
    integer(
      "role_target_early_joiner_weight",
      "points",
      500,
      0,
      10_000,
      "next_run",
      "PRO-762",
    ),
    integer(
      "role_target_openness_full_points",
      "points",
      60,
      10,
      1000,
      "next_run",
      "PRO-762",
    ),
    integer(
      "role_target_openness_change_points",
      "points",
      10,
      1,
      1000,
      "next_run",
      "PRO-762",
    ),
    integer(
      "role_target_industry_candidate_limit",
      "companies",
      100,
      0,
      100,
      "next_run",
      "PRO-762",
    ),
    integer(
      "role_target_move_places",
      "places",
      5,
      1,
      50,
      "next_read",
      "PRO-762",
    ),
    integer(
      "role_target_hint_feeder_count",
      "companies",
      10,
      0,
      25,
      "next_run",
      "PRO-762",
    ),
  ]);

export const talentIntelligencePolicySettingKeys: readonly string[] =
  Object.freeze(talentIntelligencePolicySettings.map((setting) => setting.key));

/** What the problems of a change are called, in the database as well. */
export const talentIntelligencePolicyProblemCodes = [
  "unknown_setting",
  "missing_setting",
  "not_an_integer",
  "below_minimum",
  "above_maximum",
] as const;
export type TalentIntelligencePolicyProblemCode =
  (typeof talentIntelligencePolicyProblemCodes)[number];

/**
 * One reason a settings document is refused. `minimum` and `maximum` are the limits the value was held
 * to, or null where the setting has none to name.
 */
export type TalentIntelligencePolicyProblem = Readonly<{
  setting: string;
  code: TalentIntelligencePolicyProblemCode;
  minimum: number | null;
  maximum: number | null;
}>;

/** The longest reason a Member may give for a change, in characters. */
export const talentIntelligencePolicyReasonMaximum = 1000;

/**
 * What the save door names when the request itself is malformed, before any setting is looked at. A
 * problem carries one of these codes or one of `talentIntelligencePolicyProblemCodes`.
 */
export const talentIntelligencePolicyRequestProblemCodes = [
  "expected_version_invalid",
  "reason_invalid",
  "changes_invalid",
  "correlation_invalid",
] as const;
export type TalentIntelligencePolicyRequestProblemCode =
  (typeof talentIntelligencePolicyRequestProblemCodes)[number];

export type TalentIntelligencePolicyValues = Readonly<Record<string, unknown>>;

const settingsByKey: ReadonlyMap<string, TalentIntelligencePolicySetting> =
  new Map(
    talentIntelligencePolicySettings.map((setting) => [setting.key, setting]),
  );

/** The seeded version's values, by column name: the settings a Member starts from. */
export const talentIntelligencePolicyDefaults: TalentIntelligencePolicyValues =
  Object.freeze(
    Object.fromEntries(
      talentIntelligencePolicySettings.map((setting) => [
        setting.key,
        setting.default,
      ]),
    ),
  );

export function findTalentIntelligencePolicySetting(
  key: string,
): TalentIntelligencePolicySetting | undefined {
  return settingsByKey.get(key);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Every problem in a settings document, in the order the catalogue lists the settings, then the unknown
 * keys in byte order. `complete` asks for every setting: a stored snapshot is checked without it, so a
 * column a later version adds does not make an older snapshot invalid.
 */
export function checkTalentIntelligencePolicySettings(
  values: unknown,
  options: Readonly<{ complete: boolean }> = { complete: true },
): readonly TalentIntelligencePolicyProblem[] {
  if (!isRecord(values)) {
    return Object.freeze([
      Object.freeze({
        setting: "settings",
        code: "unknown_setting" as const,
        minimum: null,
        maximum: null,
      }),
    ]);
  }
  const problems: TalentIntelligencePolicyProblem[] = [];
  const problem = (
    setting: string,
    code: TalentIntelligencePolicyProblemCode,
    minimum: number | null,
    maximum: number | null,
  ) => problems.push(Object.freeze({ setting, code, minimum, maximum }));
  for (const setting of talentIntelligencePolicySettings) {
    if (!Object.hasOwn(values, setting.key)) {
      if (options.complete) problem(setting.key, "missing_setting", null, null);
      continue;
    }
    const value = values[setting.key];
    if (typeof value !== "number" || !Number.isSafeInteger(value)) {
      problem(setting.key, "not_an_integer", setting.minimum, setting.maximum);
    } else if (value < setting.minimum) {
      problem(setting.key, "below_minimum", setting.minimum, setting.maximum);
    } else if (value > setting.maximum) {
      problem(setting.key, "above_maximum", setting.minimum, setting.maximum);
    }
  }
  for (const key of Object.keys(values).sort()) {
    if (!settingsByKey.has(key)) problem(key, "unknown_setting", null, null);
  }
  return Object.freeze(problems);
}

export type TalentIntelligencePolicyDiff = Readonly<{
  /** The current settings with the changes laid over them. */
  settings: TalentIntelligencePolicyValues;
  /** The keys whose value differs from the current one, in catalogue order, then any unknown key. */
  changedKeys: readonly string[];
}>;

/**
 * What a change does to the current settings. A key set to the value it already has is not a change,
 * so setting the current values again changes nothing.
 */
export function diffTalentIntelligencePolicy(
  current: TalentIntelligencePolicyValues,
  changes: TalentIntelligencePolicyValues,
): TalentIntelligencePolicyDiff {
  const settings: Record<string, unknown> = { ...current, ...changes };
  const known = talentIntelligencePolicySettingKeys.filter(
    (key) => Object.hasOwn(changes, key) && current[key] !== changes[key],
  );
  const unknown = Object.keys(changes)
    .filter((key) => !settingsByKey.has(key))
    .sort();
  return Object.freeze({
    settings: Object.freeze(settings),
    changedKeys: Object.freeze([...known, ...unknown]),
  });
}
