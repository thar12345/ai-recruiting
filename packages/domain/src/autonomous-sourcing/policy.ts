import {
  defaultMarketSignalRulesDocument,
  parseMarketSignalRulesDocument,
  type MarketSignalRulesDocument,
} from "../market-signals/signal-kinds.ts";

/**
 * The autonomous sourcing engine's tuning numbers: what each setting is, its default and the limits an
 * operator may move it between. Every column of `app.autonomous_sourcing_policy_versions` that holds a
 * number the engine reads has one entry, and the entry is the only place its default and limits are
 * written for TypeScript.
 *
 * The operator limits are the database's own: `private.autonomous_sourcing_policy_setting_problems`
 * holds the same table and refuses what this module refuses, with the same codes.
 * `scripts/database/autonomous-sourcing-policy-catalogue.test.ts` fails when a column, a default or a
 * bound differs from the entry here, or when a bound lies outside its column's own check.
 *
 * Money is in millionths of a US dollar. A limit is narrower than the column's check only where the
 * engine cannot use more: a search keeps at most 100 profiles, the active learning prompt's output
 * schema accepts at most 10 examples (the lines setting caps a Role's whole list, so it keeps 50), and
 * the money ceilings bound what one mistyped number can authorise.
 */

export const autonomousSourcingPolicyGroups = [
  "spend",
  "cycle_size",
  "review",
  "learning",
  "market",
  "signal_fades",
] as const;
export type AutonomousSourcingPolicyGroup =
  (typeof autonomousSourcingPolicyGroups)[number];

/** When a new value starts to count. A running cycle keeps the version it opened under. */
export const autonomousSourcingPolicyAppliesAt = [
  "at_once",
  "next_cycle",
  "next_sweep",
  "next_scan",
  "next_learning_run",
  "next_utc_day",
  "next_tracking_pass",
  "next_recompute",
] as const;
export type AutonomousSourcingPolicyAppliesAt =
  (typeof autonomousSourcingPolicyAppliesAt)[number];

export const autonomousSourcingPolicyUnits = [
  "micro_usd",
  "count",
  "percent",
  "days",
  "credits",
] as const;
export type AutonomousSourcingPolicyUnit =
  (typeof autonomousSourcingPolicyUnits)[number];

export type AutonomousSourcingPolicyIntegerSetting = Readonly<{
  key: string;
  kind: "integer";
  unit: AutonomousSourcingPolicyUnit;
  default: number;
  minimum: number;
  maximum: number;
  group: AutonomousSourcingPolicyGroup;
  appliesAt: AutonomousSourcingPolicyAppliesAt;
  ticket: string;
}>;

export type AutonomousSourcingPolicyRulesSetting = Readonly<{
  key: "market_signal_rules_json";
  kind: "rules";
  default: MarketSignalRulesDocument;
  group: "signal_fades";
  appliesAt: AutonomousSourcingPolicyAppliesAt;
  ticket: string;
}>;

export type AutonomousSourcingPolicySetting =
  AutonomousSourcingPolicyIntegerSetting | AutonomousSourcingPolicyRulesSetting;

const integer = (
  key: string,
  unit: AutonomousSourcingPolicyUnit,
  defaultValue: number,
  minimum: number,
  maximum: number,
  group: AutonomousSourcingPolicyGroup,
  appliesAt: AutonomousSourcingPolicyAppliesAt,
  ticket: string,
): AutonomousSourcingPolicyIntegerSetting =>
  Object.freeze({
    key,
    kind: "integer",
    unit,
    default: defaultValue,
    minimum,
    maximum,
    group,
    appliesAt,
    ticket,
  });

/** One entry per policy column, in the table's column order. */
export const autonomousSourcingPolicySettings: readonly AutonomousSourcingPolicySetting[] =
  Object.freeze([
    integer(
      "cycle_cap_micro_usd",
      "micro_usd",
      75_000_000,
      1_000_000,
      1_000_000_000,
      "spend",
      "next_cycle",
      "PRO-631",
    ),
    integer(
      "monthly_role_cap_micro_usd",
      "micro_usd",
      500_000_000,
      1_000_000,
      10_000_000_000,
      "spend",
      "at_once",
      "PRO-631",
    ),
    integer(
      "profiles_per_company",
      "count",
      50,
      1,
      100,
      "cycle_size",
      "next_cycle",
      "PRO-631",
    ),
    integer(
      "companies_per_cycle",
      "count",
      15,
      1,
      50,
      "cycle_size",
      "next_cycle",
      "PRO-631",
    ),
    integer(
      "reject_sample_percent",
      "percent",
      10,
      0,
      100,
      "review",
      "next_cycle",
      "PRO-645",
    ),
    integer(
      "reject_sample_max",
      "count",
      10,
      0,
      50,
      "review",
      "next_cycle",
      "PRO-645",
    ),
    integer(
      "learning_lines_max",
      "count",
      15,
      1,
      50,
      "learning",
      "at_once",
      "PRO-646",
    ),
    integer(
      "learning_examples_max",
      "count",
      10,
      0,
      10,
      "learning",
      "next_learning_run",
      "PRO-646",
    ),
    integer(
      "decision_batch_min",
      "count",
      10,
      1,
      100,
      "review",
      "next_sweep",
      "PRO-647",
    ),
    integer(
      "cycle_decided_percent",
      "percent",
      80,
      1,
      100,
      "review",
      "next_sweep",
      "PRO-647",
    ),
    integer(
      "learning_decisions_max",
      "count",
      150,
      10,
      500,
      "learning",
      "next_learning_run",
      "PRO-647",
    ),
    integer(
      "company_drop_min_decisions",
      "count",
      10,
      1,
      1000,
      "review",
      "next_cycle",
      "PRO-648",
    ),
    integer(
      "company_drop_max_approval_percent",
      "percent",
      10,
      0,
      100,
      "review",
      "next_cycle",
      "PRO-648",
    ),
    integer(
      "persona_rewrite_min_rejects",
      "count",
      3,
      1,
      1000,
      "review",
      "next_cycle",
      "PRO-648",
    ),
    integer(
      "persona_rewrite_share_percent",
      "percent",
      50,
      1,
      100,
      "review",
      "next_cycle",
      "PRO-648",
    ),
    integer(
      "pause_queue_undecided_max",
      "count",
      150,
      1,
      10_000,
      "review",
      "next_sweep",
      "PRO-649",
    ),
    integer(
      "pause_low_approval_max_percent",
      "percent",
      5,
      0,
      100,
      "review",
      "next_sweep",
      "PRO-649",
    ),
    integer(
      "pause_low_approval_min_decisions",
      "count",
      10,
      1,
      1000,
      "review",
      "next_sweep",
      "PRO-649",
    ),
    integer(
      "role_brain_suggestion_min_disagreements",
      "count",
      5,
      2,
      100,
      "learning",
      "next_scan",
      "PRO-650",
    ),
    integer(
      "market_daily_cap_micro_usd",
      "micro_usd",
      50_000_000,
      1_000_000,
      500_000_000,
      "market",
      "next_utc_day",
      "PRO-652",
    ),
    integer(
      "market_lookup_reserve_micro_usd",
      "micro_usd",
      7_000,
      1_000,
      1_000_000,
      "market",
      "next_utc_day",
      "PRO-652",
    ),
    integer(
      "market_news_reserve_micro_usd",
      "micro_usd",
      500_000,
      10_000,
      10_000_000,
      "market",
      "next_utc_day",
      "PRO-652",
    ),
    integer(
      "market_credit_price_micro_usd",
      "micro_usd",
      300_000,
      10_000,
      10_000_000,
      "market",
      "next_utc_day",
      "PRO-652",
    ),
    integer(
      "market_backfill_reserve_credits",
      "credits",
      2,
      1,
      100,
      "market",
      "next_utc_day",
      "PRO-652",
    ),
    integer(
      "market_top_companies",
      "count",
      50,
      1,
      500,
      "market",
      "next_utc_day",
      "PRO-652",
    ),
    integer(
      "market_dormant_after_days",
      "days",
      90,
      1,
      3650,
      "market",
      "next_tracking_pass",
      "PRO-652",
    ),
    integer(
      "market_backfill_daily_limit_micro_usd",
      "micro_usd",
      40_000_000,
      1,
      500_000_000,
      "market",
      "next_utc_day",
      "PRO-653",
    ),
    Object.freeze({
      key: "market_signal_rules_json",
      kind: "rules",
      default: defaultMarketSignalRulesDocument,
      group: "signal_fades",
      appliesAt: "next_recompute",
      ticket: "PRO-655",
    } as const),
    integer(
      "market_news_industry_limit",
      "count",
      10,
      0,
      100,
      "market",
      "next_utc_day",
      "PRO-656",
    ),
    integer(
      "market_news_lookback_days",
      "days",
      90,
      1,
      730,
      "market",
      "next_utc_day",
      "PRO-656",
    ),
    integer(
      "market_news_dedupe_days",
      "days",
      14,
      0,
      90,
      "market",
      "next_utc_day",
      "PRO-656",
    ),
    integer(
      "market_news_confirmations_per_task",
      "count",
      5,
      0,
      20,
      "market",
      "next_utc_day",
      "PRO-656",
    ),
    integer(
      "market_targets_per_cycle",
      "count",
      5,
      0,
      50,
      "market",
      "next_cycle",
      "PRO-657",
    ),
    integer(
      "market_targets_max",
      "count",
      30,
      0,
      500,
      "market",
      "next_cycle",
      "PRO-657",
    ),
    integer(
      "market_fit_min_headcount",
      "count",
      200,
      1,
      10_000_000,
      "market",
      "next_cycle",
      "PRO-657",
    ),
    integer(
      "market_fit_headcount_max_age_days",
      "days",
      30,
      1,
      365,
      "market",
      "next_cycle",
      "PRO-657",
    ),
    integer(
      "low_approval_cycle_count",
      "count",
      2,
      1,
      10,
      "review",
      "next_sweep",
      "PRO-659",
    ),
  ]);

export const autonomousSourcingPolicySettingKeys: readonly string[] =
  Object.freeze(autonomousSourcingPolicySettings.map((setting) => setting.key));

/** What the problems of a change are called, in the database as well. */
export const autonomousSourcingPolicyProblemCodes = [
  "unknown_setting",
  "missing_setting",
  "not_an_integer",
  "below_minimum",
  "above_maximum",
  "invalid_rules",
  "cycle_cap_above_monthly_cap",
  "backfill_limit_above_market_cap",
  "reserve_above_market_cap",
  "market_targets_per_cycle_above_max",
] as const;
export type AutonomousSourcingPolicyProblemCode =
  (typeof autonomousSourcingPolicyProblemCodes)[number];

/**
 * One reason a settings document is refused. `minimum` and `maximum` are the limits the value was held
 * to, or null where the setting has none to name. A rule between two settings names the setting that
 * must come down, and its `maximum` is the other setting's value.
 */
export type AutonomousSourcingPolicyProblem = Readonly<{
  setting: string;
  code: AutonomousSourcingPolicyProblemCode;
  minimum: number | null;
  maximum: number | null;
}>;

/**
 * The rules between two settings, in the order they are checked: the setting named `lower` may not
 * be above the setting named `upper`. Where `zeroUpperSwitchesOff` is set, an `upper` of 0 turns the
 * feature off and leaves `lower` alone. The database holds the same list.
 */
export const autonomousSourcingPolicyPairRules = Object.freeze([
  Object.freeze({
    lower: "cycle_cap_micro_usd",
    upper: "monthly_role_cap_micro_usd",
    code: "cycle_cap_above_monthly_cap",
    zeroUpperSwitchesOff: false,
  }),
  Object.freeze({
    lower: "market_backfill_daily_limit_micro_usd",
    upper: "market_daily_cap_micro_usd",
    code: "backfill_limit_above_market_cap",
    zeroUpperSwitchesOff: false,
  }),
  Object.freeze({
    lower: "market_lookup_reserve_micro_usd",
    upper: "market_daily_cap_micro_usd",
    code: "reserve_above_market_cap",
    zeroUpperSwitchesOff: false,
  }),
  Object.freeze({
    lower: "market_news_reserve_micro_usd",
    upper: "market_daily_cap_micro_usd",
    code: "reserve_above_market_cap",
    zeroUpperSwitchesOff: false,
  }),
  Object.freeze({
    lower: "market_targets_per_cycle",
    upper: "market_targets_max",
    code: "market_targets_per_cycle_above_max",
    zeroUpperSwitchesOff: true,
  }),
] as const satisfies readonly Readonly<{
  lower: string;
  upper: string;
  code: AutonomousSourcingPolicyProblemCode;
  zeroUpperSwitchesOff: boolean;
}>[]);

export type AutonomousSourcingPolicyValues = Readonly<Record<string, unknown>>;

const settingsByKey: ReadonlyMap<string, AutonomousSourcingPolicySetting> =
  new Map(
    autonomousSourcingPolicySettings.map((setting) => [setting.key, setting]),
  );

/** The seeded version's values, by column name: the settings an operator starts from. */
export const autonomousSourcingPolicyDefaults: AutonomousSourcingPolicyValues =
  Object.freeze(
    Object.fromEntries(
      autonomousSourcingPolicySettings.map((setting) => [
        setting.key,
        setting.default,
      ]),
    ),
  );

export function findAutonomousSourcingPolicySetting(
  key: string,
): AutonomousSourcingPolicySetting | undefined {
  return settingsByKey.get(key);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function numberAt(values: Record<string, unknown>, key: string): number | null {
  const value = values[key];
  return typeof value === "number" && Number.isSafeInteger(value)
    ? value
    : null;
}

/**
 * Every problem in a settings document, in the order the catalogue lists the settings, then the unknown
 * keys in byte order, then the rules between settings. `complete` asks for every setting: a stored
 * snapshot is checked without it, so a column a later version adds does not make an older snapshot
 * invalid.
 *
 * The rule between two settings is only checked when both are valid numbers, so one bad value is
 * named once. `market_targets_per_cycle_above_max` leaves 0 alone on either side, because a market
 * group with no room is how it is switched off.
 */
export function checkAutonomousSourcingPolicySettings(
  values: unknown,
  options: Readonly<{ complete: boolean }> = { complete: true },
): readonly AutonomousSourcingPolicyProblem[] {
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
  const problems: AutonomousSourcingPolicyProblem[] = [];
  const problem = (
    setting: string,
    code: AutonomousSourcingPolicyProblemCode,
    minimum: number | null,
    maximum: number | null,
  ) => problems.push(Object.freeze({ setting, code, minimum, maximum }));
  const valid = new Set<string>();
  for (const setting of autonomousSourcingPolicySettings) {
    if (!Object.hasOwn(values, setting.key)) {
      if (options.complete) problem(setting.key, "missing_setting", null, null);
      continue;
    }
    const value = values[setting.key];
    if (setting.kind === "rules") {
      if (parseMarketSignalRulesDocument(value) === null) {
        problem(setting.key, "invalid_rules", null, null);
      } else {
        valid.add(setting.key);
      }
      continue;
    }
    if (typeof value !== "number" || !Number.isSafeInteger(value)) {
      problem(setting.key, "not_an_integer", setting.minimum, setting.maximum);
    } else if (value < setting.minimum) {
      problem(setting.key, "below_minimum", setting.minimum, setting.maximum);
    } else if (value > setting.maximum) {
      problem(setting.key, "above_maximum", setting.minimum, setting.maximum);
    } else {
      valid.add(setting.key);
    }
  }
  for (const key of Object.keys(values).sort()) {
    if (!settingsByKey.has(key)) problem(key, "unknown_setting", null, null);
  }

  for (const rule of autonomousSourcingPolicyPairRules) {
    const lowerValue = numberAt(values, rule.lower);
    const upperValue = numberAt(values, rule.upper);
    const lowerSetting = settingsByKey.get(rule.lower);
    if (
      !valid.has(rule.lower) ||
      !valid.has(rule.upper) ||
      lowerValue === null ||
      upperValue === null ||
      lowerSetting?.kind !== "integer" ||
      lowerValue <= upperValue ||
      (rule.zeroUpperSwitchesOff && upperValue === 0)
    ) {
      continue;
    }
    problem(rule.lower, rule.code, lowerSetting.minimum, upperValue);
  }
  return Object.freeze(problems);
}

function sameValue(left: unknown, right: unknown): boolean {
  if (isRecord(left) && isRecord(right)) {
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    return (
      leftKeys.length === rightKeys.length &&
      leftKeys.every(
        (key, index) =>
          key === rightKeys[index] && sameValue(left[key], right[key]),
      )
    );
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length &&
      left.every((item, index) => sameValue(item, right[index]))
    );
  }
  return left === right;
}

export type AutonomousSourcingPolicyDiff = Readonly<{
  /** The current settings with the changes laid over them. */
  settings: AutonomousSourcingPolicyValues;
  /** The keys whose value differs from the current one, in catalogue order, then any unknown key. */
  changedKeys: readonly string[];
}>;

/**
 * What a change does to the current settings. A key set to the value it already has is not a change,
 * so setting the current values again changes nothing. The rules document is replaced whole and
 * compared by value, not by key order.
 */
export function diffAutonomousSourcingPolicy(
  current: AutonomousSourcingPolicyValues,
  changes: AutonomousSourcingPolicyValues,
): AutonomousSourcingPolicyDiff {
  const settings: Record<string, unknown> = { ...current, ...changes };
  const known = autonomousSourcingPolicySettingKeys.filter(
    (key) =>
      Object.hasOwn(changes, key) && !sameValue(current[key], changes[key]),
  );
  const unknown = Object.keys(changes)
    .filter((key) => !settingsByKey.has(key))
    .sort();
  return Object.freeze({
    settings: Object.freeze(settings),
    changedKeys: Object.freeze([...known, ...unknown]),
  });
}
