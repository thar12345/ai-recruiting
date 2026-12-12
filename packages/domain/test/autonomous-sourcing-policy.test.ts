import { describe, expect, it } from "vitest";

import {
  autonomousSourcingPolicyAppliesAt,
  autonomousSourcingPolicyDefaults,
  autonomousSourcingPolicyGroups,
  autonomousSourcingPolicyPairRules,
  autonomousSourcingPolicyProblemCodes,
  autonomousSourcingPolicySettingKeys,
  autonomousSourcingPolicySettings,
  autonomousSourcingPolicyUnits,
  checkAutonomousSourcingPolicySettings,
  defaultMarketSignalRulesDocument,
  diffAutonomousSourcingPolicy,
  findAutonomousSourcingPolicySetting,
} from "../src/index.js";

const defaults = autonomousSourcingPolicyDefaults;

function withChanges(changes: Record<string, unknown>) {
  return { ...defaults, ...changes };
}

describe("autonomous sourcing policy catalogue", () => {
  it("lists the fifty-five policy columns once each, in column order", () => {
    expect(autonomousSourcingPolicySettingKeys).toEqual([
      "cycle_cap_micro_usd",
      "monthly_role_cap_micro_usd",
      "profiles_per_company",
      "companies_per_cycle",
      "reject_sample_percent",
      "reject_sample_max",
      "learning_lines_max",
      "learning_examples_max",
      "decision_batch_min",
      "cycle_decided_percent",
      "learning_decisions_max",
      "company_drop_min_decisions",
      "company_drop_max_approval_percent",
      "persona_rewrite_min_rejects",
      "persona_rewrite_share_percent",
      "pause_queue_undecided_max",
      "pause_low_approval_max_percent",
      "pause_low_approval_min_decisions",
      "role_brain_suggestion_min_disagreements",
      "market_daily_cap_micro_usd",
      "market_lookup_reserve_micro_usd",
      "market_news_reserve_micro_usd",
      "market_credit_price_micro_usd",
      "market_backfill_reserve_credits",
      "market_top_companies",
      "market_dormant_after_days",
      "market_backfill_daily_limit_micro_usd",
      "market_signal_rules_json",
      "market_news_industry_limit",
      "market_news_lookback_days",
      "market_news_dedupe_days",
      "market_news_confirmations_per_task",
      "market_targets_per_cycle",
      "market_targets_max",
      "market_fit_min_headcount",
      "market_fit_headcount_max_age_days",
      "low_approval_cycle_count",
      "personas_per_role_max",
      "persona_source_companies_max",
      "persona_company_pool",
      "searches_per_cycle_max",
      "profiles_per_search",
      "market_searches_per_persona",
      "market_spend_share_max_percent",
      "search_min_new_percent",
      "search_cooldown_days",
      "judged_per_cycle_max",
      "persona_retire_min_decisions",
      "persona_retire_max_approval_percent",
      "unverifiable_must_have_percent",
      "unverifiable_must_have_min_judged",
      "review_undo_hours",
      "learning_outcome_weight_percent",
      "autostart_roles_created_from",
      "move_read_enabled",
    ]);
    expect(new Set(autonomousSourcingPolicySettingKeys).size).toBe(55);
  });

  it("gives every setting a known group, unit, effect time and ticket", () => {
    for (const setting of autonomousSourcingPolicySettings) {
      expect(autonomousSourcingPolicyGroups).toContain(setting.group);
      expect(autonomousSourcingPolicyAppliesAt).toContain(setting.appliesAt);
      expect(setting.ticket).toMatch(/^PRO-[0-9]{3}$/u);
      if (setting.kind === "integer") {
        expect(autonomousSourcingPolicyUnits).toContain(setting.unit);
      }
    }
    expect(
      autonomousSourcingPolicySettings
        .filter((setting) => setting.group === "signal_fades")
        .map((setting) => setting.key),
    ).toEqual(["market_signal_rules_json"]);
    expect(
      autonomousSourcingPolicySettings
        .filter((setting) => setting.group === "role_personas")
        .map((setting) => setting.key),
    ).toEqual(autonomousSourcingPolicySettingKeys.slice(37));
  });

  it("holds the numbers of the persona mode, the go-live date unset and the willingness step on", () => {
    expect(
      Object.fromEntries(
        autonomousSourcingPolicySettings
          .filter((setting) => setting.group === "role_personas")
          .map((setting) => [
            setting.key,
            setting.kind === "integer"
              ? [
                  setting.default,
                  setting.minimum,
                  setting.maximum,
                  setting.unit,
                  setting.appliesAt,
                ]
              : [setting.kind, setting.default, setting.appliesAt],
          ]),
      ),
    ).toEqual({
      personas_per_role_max: [15, 1, 30, "count", "next_cycle"],
      persona_source_companies_max: [12, 1, 50, "count", "next_cycle"],
      persona_company_pool: [40, 1, 200, "count", "next_cycle"],
      searches_per_cycle_max: [40, 1, 200, "count", "next_cycle"],
      profiles_per_search: [50, 1, 100, "count", "next_cycle"],
      market_searches_per_persona: [1, 0, 5, "count", "next_cycle"],
      market_spend_share_max_percent: [25, 0, 100, "percent", "next_cycle"],
      search_min_new_percent: [10, 0, 100, "percent", "next_cycle"],
      search_cooldown_days: [30, 1, 365, "days", "next_cycle"],
      judged_per_cycle_max: [200, 1, 1000, "count", "next_cycle"],
      persona_retire_min_decisions: [15, 1, 1000, "count", "next_cycle"],
      persona_retire_max_approval_percent: [5, 0, 100, "percent", "next_cycle"],
      unverifiable_must_have_percent: [70, 1, 100, "percent", "next_scan"],
      unverifiable_must_have_min_judged: [30, 1, 1000, "count", "next_scan"],
      review_undo_hours: [24, 1, 168, "hours", "at_once"],
      learning_outcome_weight_percent: [50, 0, 100, "percent", "next_sweep"],
      autostart_roles_created_from: ["date", null, "next_sweep"],
      move_read_enabled: ["switch", true, "next_cycle"],
    });
    expect(defaults.autostart_roles_created_from).toBeNull();
    expect(defaults.move_read_enabled).toBe(true);
  });

  it("keeps every default inside its limits, and the defaults pass every check", () => {
    for (const setting of autonomousSourcingPolicySettings) {
      if (setting.kind !== "integer") continue;
      expect(setting.minimum).toBeLessThanOrEqual(setting.maximum);
      expect(setting.default).toBeGreaterThanOrEqual(setting.minimum);
      expect(setting.default).toBeLessThanOrEqual(setting.maximum);
      expect(Number.isSafeInteger(setting.minimum)).toBe(true);
      expect(Number.isSafeInteger(setting.maximum)).toBe(true);
    }
    expect(checkAutonomousSourcingPolicySettings(defaults)).toEqual([]);
    expect(defaults.market_signal_rules_json).toBe(
      defaultMarketSignalRulesDocument,
    );
  });

  it("holds the seeded values the first migration wrote", () => {
    expect(defaults).toMatchObject({
      cycle_cap_micro_usd: 75_000_000,
      monthly_role_cap_micro_usd: 500_000_000,
      profiles_per_company: 50,
      companies_per_cycle: 15,
      market_daily_cap_micro_usd: 50_000_000,
      market_backfill_daily_limit_micro_usd: 40_000_000,
      market_targets_per_cycle: 5,
      market_targets_max: 30,
    });
  });

  it("finds a setting by column name", () => {
    expect(
      findAutonomousSourcingPolicySetting("profiles_per_company"),
    ).toMatchObject({
      kind: "integer",
      minimum: 1,
      maximum: 100,
    });
    expect(findAutonomousSourcingPolicySetting("profiles")).toBeUndefined();
  });

  it("limits a search to the 100 profiles it can keep and a market backfill to a positive limit", () => {
    expect(
      findAutonomousSourcingPolicySetting("profiles_per_company"),
    ).toMatchObject({
      minimum: 1,
      maximum: 100,
    });
    expect(
      findAutonomousSourcingPolicySetting(
        "market_backfill_daily_limit_micro_usd",
      ),
    ).toMatchObject({ minimum: 1, maximum: 500_000_000 });
    expect(
      findAutonomousSourcingPolicySetting("persona_rewrite_min_rejects"),
    ).toMatchObject({ minimum: 1, maximum: 1000 });
  });

  it("limits the learning examples to what the active learning prompt's schema accepts, and lets the whole list of lines reach 50", () => {
    expect(
      findAutonomousSourcingPolicySetting("learning_lines_max"),
    ).toMatchObject({ default: 15, minimum: 1, maximum: 50 });
    expect(
      findAutonomousSourcingPolicySetting("learning_examples_max"),
    ).toMatchObject({ default: 10, minimum: 0, maximum: 10 });
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({ learning_lines_max: 50, learning_examples_max: 11 }),
      ),
    ).toEqual([
      {
        setting: "learning_examples_max",
        code: "above_maximum",
        minimum: 0,
        maximum: 10,
      },
    ]);
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({ learning_lines_max: 51 }),
      ),
    ).toEqual([
      {
        setting: "learning_lines_max",
        code: "above_maximum",
        minimum: 1,
        maximum: 50,
      },
    ]);
  });

  it("counts how many low approval cycles in a row pause a Role from 1 to 10, two by default, at the next sweep", () => {
    expect(
      findAutonomousSourcingPolicySetting("low_approval_cycle_count"),
    ).toEqual({
      appliesAt: "next_sweep",
      default: 2,
      group: "review",
      key: "low_approval_cycle_count",
      kind: "integer",
      maximum: 10,
      minimum: 1,
      ticket: "PRO-659",
      unit: "count",
    });
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({ low_approval_cycle_count: 0 }),
      ),
    ).toEqual([
      {
        setting: "low_approval_cycle_count",
        code: "below_minimum",
        minimum: 1,
        maximum: 10,
      },
    ]);
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({ low_approval_cycle_count: 11 }),
      ),
    ).toEqual([
      {
        setting: "low_approval_cycle_count",
        code: "above_maximum",
        minimum: 1,
        maximum: 10,
      },
    ]);
  });
});

describe("the switch and date settings", () => {
  it("accepts a boolean for a switch and refuses anything else with the code and no limits", () => {
    for (const value of [true, false]) {
      expect(
        checkAutonomousSourcingPolicySettings(
          withChanges({ move_read_enabled: value }),
        ),
      ).toEqual([]);
    }
    for (const value of [0, 1, "true", "on", null, [true], {}]) {
      expect(
        checkAutonomousSourcingPolicySettings(
          withChanges({ move_read_enabled: value }),
        ),
      ).toEqual([
        {
          setting: "move_read_enabled",
          code: "not_a_boolean",
          minimum: null,
          maximum: null,
        },
      ]);
    }
  });

  it("accepts null or a real ISO day for a date and refuses anything else", () => {
    for (const value of [null, "2026-12-01", "2028-02-29", "0001-01-01"]) {
      expect(
        checkAutonomousSourcingPolicySettings(
          withChanges({ autostart_roles_created_from: value }),
        ),
      ).toEqual([]);
    }
    for (const value of [
      "2026-02-30",
      "2027-02-29",
      "2026-13-01",
      "2026-00-10",
      "2026-04-31",
      "0000-01-01",
      "2026-1-01",
      "2026-12-01T00:00:00Z",
      " 2026-12-01",
      "tomorrow",
      "",
      20261201,
      true,
      {},
    ]) {
      expect(
        checkAutonomousSourcingPolicySettings(
          withChanges({ autostart_roles_created_from: value }),
        ),
      ).toEqual([
        {
          setting: "autostart_roles_created_from",
          code: "not_a_date",
          minimum: null,
          maximum: null,
        },
      ]);
    }
  });

  it("names a missing switch or date only when the document must be complete", () => {
    const incomplete: Record<string, unknown> = { ...defaults };
    delete incomplete.move_read_enabled;
    delete incomplete.autostart_roles_created_from;
    expect(
      checkAutonomousSourcingPolicySettings(incomplete).map(
        (problem) => problem.setting,
      ),
    ).toEqual(["autostart_roles_created_from", "move_read_enabled"]);
    expect(
      checkAutonomousSourcingPolicySettings(incomplete, { complete: false }),
    ).toEqual([]);
  });

  it("tells a changed date and a changed switch from an unchanged one", () => {
    expect(
      diffAutonomousSourcingPolicy(defaults, {
        autostart_roles_created_from: null,
        move_read_enabled: true,
      }).changedKeys,
    ).toEqual([]);
    expect(
      diffAutonomousSourcingPolicy(defaults, {
        autostart_roles_created_from: "2026-12-01",
        move_read_enabled: false,
      }).changedKeys,
    ).toEqual(["autostart_roles_created_from", "move_read_enabled"]);
  });

  it("names the two new problem codes", () => {
    expect(autonomousSourcingPolicyProblemCodes).toContain("not_a_boolean");
    expect(autonomousSourcingPolicyProblemCodes).toContain("not_a_date");
    expect(autonomousSourcingPolicyUnits).toContain("hours");
    expect(autonomousSourcingPolicyGroups).toContain("role_personas");
  });
});

describe("checkAutonomousSourcingPolicySettings", () => {
  it("names the setting, the code and the limits of a value outside them", () => {
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({ profiles_per_company: 101 }),
      ),
    ).toEqual([
      {
        setting: "profiles_per_company",
        code: "above_maximum",
        minimum: 1,
        maximum: 100,
      },
    ]);
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({ reject_sample_percent: -1 }),
      ),
    ).toEqual([
      {
        setting: "reject_sample_percent",
        code: "below_minimum",
        minimum: 0,
        maximum: 100,
      },
    ]);
  });

  it("accepts each limit exactly and refuses one past it, whatever the rules between settings say", () => {
    for (const setting of autonomousSourcingPolicySettings) {
      if (setting.kind !== "integer") continue;
      const atMinimum = checkAutonomousSourcingPolicySettings(
        withChanges({ [setting.key]: setting.minimum }),
      ).filter((problem) => problem.setting === setting.key);
      expect(atMinimum).toEqual([]);
      const atMaximum = checkAutonomousSourcingPolicySettings(
        withChanges({ [setting.key]: setting.maximum }),
      ).filter(
        (problem) =>
          problem.setting === setting.key &&
          ["below_minimum", "above_maximum", "not_an_integer"].includes(
            problem.code,
          ),
      );
      expect(atMaximum).toEqual([]);
      const below = checkAutonomousSourcingPolicySettings(
        withChanges({ [setting.key]: setting.minimum - 1 }),
      ).filter((problem) => problem.setting === setting.key);
      expect(below[0]).toEqual({
        setting: setting.key,
        code: "below_minimum",
        minimum: setting.minimum,
        maximum: setting.maximum,
      });
      const above = checkAutonomousSourcingPolicySettings(
        withChanges({ [setting.key]: setting.maximum + 1 }),
      ).filter((problem) => problem.setting === setting.key);
      expect(above[0]).toEqual({
        setting: setting.key,
        code: "above_maximum",
        minimum: setting.minimum,
        maximum: setting.maximum,
      });
    }
  });

  it("refuses a value that is not a whole number", () => {
    for (const value of [1.5, "5", null, true, Number.NaN, [5], { a: 5 }]) {
      expect(
        checkAutonomousSourcingPolicySettings(
          withChanges({ companies_per_cycle: value }),
        ),
      ).toEqual([
        {
          setting: "companies_per_cycle",
          code: "not_an_integer",
          minimum: 1,
          maximum: 50,
        },
      ]);
    }
  });

  it("refuses an unknown key and a missing one, and a missing one only when complete", () => {
    expect(
      checkAutonomousSourcingPolicySettings(withChanges({ cycle_cap: 5 })),
    ).toEqual([
      {
        setting: "cycle_cap",
        code: "unknown_setting",
        minimum: null,
        maximum: null,
      },
    ]);
    const incomplete: Record<string, unknown> = { ...defaults };
    delete incomplete.reject_sample_max;
    expect(checkAutonomousSourcingPolicySettings(incomplete)).toEqual([
      {
        setting: "reject_sample_max",
        code: "missing_setting",
        minimum: null,
        maximum: null,
      },
    ]);
    expect(
      checkAutonomousSourcingPolicySettings(incomplete, { complete: false }),
    ).toEqual([]);
    expect(checkAutonomousSourcingPolicySettings(null)).toEqual([
      {
        setting: "settings",
        code: "unknown_setting",
        minimum: null,
        maximum: null,
      },
    ]);
  });

  it("refuses rules the reader would refuse", () => {
    for (const rules of [
      null,
      {},
      { ...defaultMarketSignalRulesDocument, schemaVersion: 2 },
      "{}",
    ]) {
      expect(
        checkAutonomousSourcingPolicySettings(
          withChanges({ market_signal_rules_json: rules }),
        ),
      ).toEqual([
        {
          setting: "market_signal_rules_json",
          code: "invalid_rules",
          minimum: null,
          maximum: null,
        },
      ]);
    }
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({
          market_signal_rules_json: {
            ...defaultMarketSignalRulesDocument,
            fadeMonths: {
              ...defaultMarketSignalRulesDocument.fadeMonths,
              layoffs: 120,
            },
          },
        }),
      ),
    ).toEqual([]);
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({
          market_signal_rules_json: {
            ...defaultMarketSignalRulesDocument,
            fadeMonths: {
              ...defaultMarketSignalRulesDocument.fadeMonths,
              layoffs: 121,
            },
          },
        }),
      ),
    ).toEqual([
      {
        setting: "market_signal_rules_json",
        code: "invalid_rules",
        minimum: null,
        maximum: null,
      },
    ]);
  });

  it("holds a cycle cap to the monthly cap", () => {
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({ cycle_cap_micro_usd: 600_000_000 }),
      ),
    ).toEqual([
      {
        setting: "cycle_cap_micro_usd",
        code: "cycle_cap_above_monthly_cap",
        minimum: 1_000_000,
        maximum: 500_000_000,
      },
    ]);
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({ cycle_cap_micro_usd: 500_000_000 }),
      ),
    ).toEqual([]);
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({ monthly_role_cap_micro_usd: 50_000_000 }),
      ),
    ).toEqual([
      {
        setting: "cycle_cap_micro_usd",
        code: "cycle_cap_above_monthly_cap",
        minimum: 1_000_000,
        maximum: 50_000_000,
      },
    ]);
  });

  it("holds the market backfill limit and both reserves to the market day's cap", () => {
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({ market_daily_cap_micro_usd: 30_000_000 }),
      ),
    ).toEqual([
      {
        setting: "market_backfill_daily_limit_micro_usd",
        code: "backfill_limit_above_market_cap",
        minimum: 1,
        maximum: 30_000_000,
      },
    ]);
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({
          market_daily_cap_micro_usd: 1_000_000,
          market_backfill_daily_limit_micro_usd: 1_000_000,
          market_news_reserve_micro_usd: 2_000_000,
          market_lookup_reserve_micro_usd: 1_000_000,
        }),
      ),
    ).toEqual([
      {
        setting: "market_news_reserve_micro_usd",
        code: "reserve_above_market_cap",
        minimum: 10_000,
        maximum: 1_000_000,
      },
    ]);
  });

  it("holds the market group's per-cycle number to its maximum, and leaves 0 to switch it off", () => {
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({ market_targets_per_cycle: 31 }),
      ),
    ).toEqual([
      {
        setting: "market_targets_per_cycle",
        code: "market_targets_per_cycle_above_max",
        minimum: 0,
        maximum: 30,
      },
    ]);
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({ market_targets_per_cycle: 30 }),
      ),
    ).toEqual([]);
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({ market_targets_max: 0 }),
      ),
    ).toEqual([]);
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({ market_targets_per_cycle: 0 }),
      ),
    ).toEqual([]);
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({ market_targets_per_cycle: 0, market_targets_max: 0 }),
      ),
    ).toEqual([]);
  });

  it("names a bad value once and checks no rule between settings with it", () => {
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({
          monthly_role_cap_micro_usd: 10_000_000_001,
          cycle_cap_micro_usd: 20_000_000_000,
        }),
      ).map((problem) => `${problem.setting}:${problem.code}`),
    ).toEqual([
      "cycle_cap_micro_usd:above_maximum",
      "monthly_role_cap_micro_usd:above_maximum",
    ]);
  });

  it("lists problems in catalogue order, then unknown keys, then rules between settings", () => {
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({
          zzz: 1,
          market_top_companies: 0,
          profiles_per_company: 0,
          market_targets_per_cycle: 40,
        }),
      ).map((problem) => `${problem.setting}:${problem.code}`),
    ).toEqual([
      "profiles_per_company:below_minimum",
      "market_top_companies:below_minimum",
      "zzz:unknown_setting",
      "market_targets_per_cycle:market_targets_per_cycle_above_max",
    ]);
  });

  it("lists unknown keys in byte order whatever order they were given", () => {
    expect(
      checkAutonomousSourcingPolicySettings(
        withChanges({ zzz: 1, Zeta: 2, aaa: 3 }),
      ).map((problem) => problem.setting),
    ).toEqual(["Zeta", "aaa", "zzz"]);
  });

  it("lists the rules between settings in the order they are checked, each between two integer settings", () => {
    expect(
      autonomousSourcingPolicyPairRules.map(
        (rule) =>
          `${rule.lower}<=${rule.upper}:${rule.code}:${rule.zeroUpperSwitchesOff}`,
      ),
    ).toEqual([
      "cycle_cap_micro_usd<=monthly_role_cap_micro_usd:cycle_cap_above_monthly_cap:false",
      "market_backfill_daily_limit_micro_usd<=market_daily_cap_micro_usd:backfill_limit_above_market_cap:false",
      "market_lookup_reserve_micro_usd<=market_daily_cap_micro_usd:reserve_above_market_cap:false",
      "market_news_reserve_micro_usd<=market_daily_cap_micro_usd:reserve_above_market_cap:false",
      "market_targets_per_cycle<=market_targets_max:market_targets_per_cycle_above_max:true",
    ]);
    for (const rule of autonomousSourcingPolicyPairRules) {
      expect(findAutonomousSourcingPolicySetting(rule.lower)?.kind).toBe(
        "integer",
      );
      expect(findAutonomousSourcingPolicySetting(rule.upper)?.kind).toBe(
        "integer",
      );
      expect(autonomousSourcingPolicyProblemCodes).toContain(rule.code);
    }
  });

  it("uses only the codes the database knows", () => {
    expect([...autonomousSourcingPolicyProblemCodes]).toEqual([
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
      "not_a_boolean",
      "not_a_date",
    ]);
  });
});

describe("diffAutonomousSourcingPolicy", () => {
  it("lists the keys that differ, in catalogue order, with the changes laid over the current values", () => {
    const diff = diffAutonomousSourcingPolicy(defaults, {
      profiles_per_company: 20,
      cycle_cap_micro_usd: 50_000_000,
    });
    expect(diff.changedKeys).toEqual([
      "cycle_cap_micro_usd",
      "profiles_per_company",
    ]);
    expect(diff.settings).toEqual({
      ...defaults,
      cycle_cap_micro_usd: 50_000_000,
      profiles_per_company: 20,
    });
  });

  it("calls the current values again no change", () => {
    expect(
      diffAutonomousSourcingPolicy(defaults, {
        companies_per_cycle: 15,
        market_signal_rules_json: structuredClone(
          defaultMarketSignalRulesDocument,
        ),
      }).changedKeys,
    ).toEqual([]);
  });

  it("compares rules by value whatever the key order", () => {
    const reordered = Object.fromEntries(
      Object.entries(defaultMarketSignalRulesDocument).reverse(),
    );
    expect(
      diffAutonomousSourcingPolicy(defaults, {
        market_signal_rules_json: reordered,
      }).changedKeys,
    ).toEqual([]);
    expect(
      diffAutonomousSourcingPolicy(defaults, {
        market_signal_rules_json: {
          ...defaultMarketSignalRulesDocument,
          unknownGraceDays: 15,
        },
      }).changedKeys,
    ).toEqual(["market_signal_rules_json"]);
  });

  it("keeps an unknown key as a change so the check can name it", () => {
    expect(
      diffAutonomousSourcingPolicy(defaults, { zzz: 1, aaa: 2 }).changedKeys,
    ).toEqual(["aaa", "zzz"]);
  });

  it("changes nothing in its arguments", () => {
    const current = { ...defaults };
    const changes = { reject_sample_max: 5 };
    diffAutonomousSourcingPolicy(current, changes);
    expect(current).toEqual(defaults);
    expect(changes).toEqual({ reject_sample_max: 5 });
  });
});
