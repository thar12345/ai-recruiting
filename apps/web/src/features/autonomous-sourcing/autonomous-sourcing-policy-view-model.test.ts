import {
  autonomousSourcingPolicyGroups,
  autonomousSourcingPolicySettings,
} from "@provena/domain";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../messages/en.json";
import type { AutonomousSourcingPolicyRowView } from "./autonomous-sourcing-policy-state";
import {
  currentPolicyFixture,
  policyWeekTimeZone,
  seedPolicyFixture,
} from "./autonomous-sourcing-policy-test-fixtures";
import {
  autonomousSourcingPolicyItemIds,
  toAutonomousSourcingPolicyView,
} from "./autonomous-sourcing-policy-view-model";

const copy = englishMessages.Product.AutonomousSourcing.settings;

const expectedGroups = {
  spend: ["cycle_cap_micro_usd", "monthly_role_cap_micro_usd"],
  cycle_size: ["profiles_per_company", "companies_per_cycle"],
  review: [
    "reject_sample_percent",
    "reject_sample_max",
    "decision_batch_min",
    "cycle_decided_percent",
    "company_drop_min_decisions",
    "company_drop_max_approval_percent",
    "persona_rewrite_min_rejects",
    "persona_rewrite_share_percent",
    "pause_queue_undecided_max",
    "pause_low_approval_max_percent",
    "pause_low_approval_min_decisions",
    "low_approval_cycle_count",
  ],
  learning: [
    "learning_lines_max",
    "learning_examples_max",
    "learning_decisions_max",
    "role_brain_suggestion_min_disagreements",
  ],
  market: [
    "market_daily_cap_micro_usd",
    "market_lookup_reserve_micro_usd",
    "market_news_reserve_micro_usd",
    "market_credit_price_micro_usd",
    "market_backfill_reserve_credits",
    "market_top_companies",
    "market_dormant_after_days",
    "market_backfill_daily_limit_micro_usd",
    "market_news_industry_limit",
    "market_news_lookback_days",
    "market_news_dedupe_days",
    "market_news_confirmations_per_task",
    "market_targets_per_cycle",
    "market_targets_max",
    "market_fit_min_headcount",
    "market_fit_headcount_max_age_days",
  ],
  signal_fades: [
    "fade_layoffs",
    "fade_stalled_funding",
    "fade_headcount_shrinking",
    "fade_hiring_freeze",
    "fade_down_round",
    "fade_leadership_exits",
    "fade_acquired",
    "fade_rto_mandate",
    "fade_vesting_cohort",
    "fade_strategy_change",
    "weight_low",
    "weight_medium",
    "weight_high",
  ],
  role_personas: [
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
  ],
} as const;

function rowsOf(view: ReturnType<typeof toAutonomousSourcingPolicyView>) {
  return new Map<string, AutonomousSourcingPolicyRowView>(
    view.groups.flatMap((group) => group.rows.map((row) => [row.id, row])),
  );
}

describe("toAutonomousSourcingPolicyView", () => {
  it("puts every setting in the catalogue into exactly one group, in the catalogue's order", () => {
    const view = toAutonomousSourcingPolicyView(
      currentPolicyFixture(),
      policyWeekTimeZone,
    );

    expect(view.groups.map((group) => group.group)).toEqual([
      ...autonomousSourcingPolicyGroups,
    ]);
    expect(
      Object.fromEntries(
        view.groups.map((group) => [
          group.group,
          group.rows.map((row) => row.id),
        ]),
      ),
    ).toEqual(expectedGroups);
    expect(
      view.groups.reduce((total, group) => total + group.rows.length, 0),
    ).toBe(67);
    expect(
      autonomousSourcingPolicySettings.filter(
        (setting) => setting.kind === "integer",
      ),
    ).toHaveLength(52);
  });

  it("has a label for every row, a title and a description for every group, and no label without a row", () => {
    expect([...autonomousSourcingPolicyItemIds].sort()).toEqual(
      Object.keys(copy.items).sort(),
    );
    expect(Object.keys(copy.groups)).toEqual([
      ...autonomousSourcingPolicyGroups,
    ]);
    expect(Object.keys(copy.appliesAt).sort()).toEqual(
      [
        ...new Set(autonomousSourcingPolicySettings.map((s) => s.appliesAt)),
      ].sort(),
    );
  });

  it("shows money in dollars, percents as fractions, and other units as stored", () => {
    const rows = rowsOf(
      toAutonomousSourcingPolicyView(
        currentPolicyFixture(),
        policyWeekTimeZone,
      ),
    );

    expect(rows.get("cycle_cap_micro_usd")?.value).toEqual({
      kind: "money",
      value: 80,
    });
    expect(rows.get("monthly_role_cap_micro_usd")?.value).toEqual({
      kind: "money",
      value: 600.5,
    });
    expect(rows.get("market_lookup_reserve_micro_usd")?.value).toEqual({
      kind: "money",
      value: 0.0075,
    });
    expect(rows.get("reject_sample_percent")?.value).toEqual({
      kind: "percent",
      value: 0.15,
    });
    expect(rows.get("profiles_per_company")?.value).toEqual({
      kind: "count",
      value: 40,
    });
    expect(rows.get("market_dormant_after_days")?.value).toEqual({
      kind: "days",
      value: 120,
    });
    expect(rows.get("market_backfill_reserve_credits")?.value).toEqual({
      kind: "credits",
      value: 3,
    });
  });

  it("shows the persona numbers, hours included, in the same units", () => {
    const rows = rowsOf(
      toAutonomousSourcingPolicyView(
        currentPolicyFixture(),
        policyWeekTimeZone,
      ),
    );

    expect(rows.get("review_undo_hours")?.value).toEqual({
      kind: "hours",
      value: 24,
    });
    expect(rows.get("market_spend_share_max_percent")?.value).toEqual({
      kind: "percent",
      value: 0.25,
    });
    expect(rows.get("search_cooldown_days")?.value).toEqual({
      kind: "days",
      value: 30,
    });
    expect(rows.get("personas_per_role_max")?.value).toEqual({
      kind: "count",
      value: 15,
    });
  });

  it("shows the willingness step as on or off and the go-live date as the day or unset", () => {
    const seeded = rowsOf(
      toAutonomousSourcingPolicyView(seedPolicyFixture(), policyWeekTimeZone),
    );
    expect(seeded.get("move_read_enabled")?.value).toEqual({ kind: "on" });
    expect(seeded.get("autostart_roles_created_from")?.value).toEqual({
      kind: "unset",
    });

    const changed = rowsOf(
      toAutonomousSourcingPolicyView(
        currentPolicyFixture({
          dateSettings: { autostart_roles_created_from: "2026-12-01" },
          switchSettings: { move_read_enabled: false },
        }),
        policyWeekTimeZone,
      ),
    );
    expect(changed.get("move_read_enabled")?.value).toEqual({ kind: "off" });
    expect(changed.get("autostart_roles_created_from")?.value).toEqual({
      kind: "date",
      value: "2026-12-01",
    });
    expect(
      [
        "autostart_roles_created_from",
        "move_read_enabled",
        "review_undo_hours",
        "learning_outcome_weight_percent",
      ].map((id) => [id, changed.get(id)?.appliesAt]),
    ).toEqual([
      ["autostart_roles_created_from", "next_sweep"],
      ["move_read_enabled", "next_cycle"],
      ["review_undo_hours", "at_once"],
      ["learning_outcome_weight_percent", "next_sweep"],
    ]);
  });

  it("refuses a policy that lacks a switch or a date, rather than showing it empty", () => {
    expect(() =>
      toAutonomousSourcingPolicyView(
        currentPolicyFixture({ switchSettings: {} }),
        policyWeekTimeZone,
      ),
    ).toThrow("Missing policy setting");
    expect(() =>
      toAutonomousSourcingPolicyView(
        currentPolicyFixture({ dateSettings: {} }),
        policyWeekTimeZone,
      ),
    ).toThrow("Missing policy setting");
  });

  it("shows the rules' fades and weights, and a fade that holds while its data rule does", () => {
    const rows = rowsOf(
      toAutonomousSourcingPolicyView(
        currentPolicyFixture(),
        policyWeekTimeZone,
      ),
    );

    expect(rows.get("fade_layoffs")?.value).toEqual({
      kind: "fadeMonths",
      value: 18,
    });
    expect(rows.get("fade_stalled_funding")?.value).toEqual({ kind: "noFade" });
    expect(rows.get("fade_vesting_cohort")?.value).toEqual({ kind: "noFade" });
    expect(
      ["low", "medium", "high"].map((strength) => [
        strength,
        rows.get(`weight_${strength}`)?.value,
      ]),
    ).toEqual([
      ["low", { kind: "weight", value: 11 }],
      ["medium", { kind: "weight", value: 55 }],
      ["high", { kind: "weight", value: 90 }],
    ]);
  });

  it("carries when each change takes effect from the catalogue", () => {
    const rows = rowsOf(
      toAutonomousSourcingPolicyView(
        currentPolicyFixture(),
        policyWeekTimeZone,
      ),
    );

    expect(
      [
        "cycle_cap_micro_usd",
        "monthly_role_cap_micro_usd",
        "learning_lines_max",
        "low_approval_cycle_count",
        "role_brain_suggestion_min_disagreements",
        "learning_examples_max",
        "market_daily_cap_micro_usd",
        "market_dormant_after_days",
        "fade_layoffs",
        "weight_high",
      ].map((id) => [id, rows.get(id)?.appliesAt]),
    ).toEqual([
      ["cycle_cap_micro_usd", "next_cycle"],
      ["monthly_role_cap_micro_usd", "at_once"],
      ["learning_lines_max", "at_once"],
      ["low_approval_cycle_count", "next_sweep"],
      ["role_brain_suggestion_min_disagreements", "next_scan"],
      ["learning_examples_max", "next_learning_run"],
      ["market_daily_cap_micro_usd", "next_utc_day"],
      ["market_dormant_after_days", "next_tracking_pass"],
      ["fade_layoffs", "next_recompute"],
      ["weight_high", "next_recompute"],
    ]);
  });

  it("describes an operator's version with its number, UTC time and reason", () => {
    const view = toAutonomousSourcingPolicyView(
      currentPolicyFixture(),
      policyWeekTimeZone,
    );

    expect(view).toMatchObject({
      changedAt: "2026-11-24T23:59:59.000Z",
      isDefault: false,
      reason: "Raise the cycle cap for the pilot Roles",
      versionNumber: 3,
      weekTimeZone: "America/Chicago",
    });
  });

  it("describes the seeded version as the defaults, with no reason", () => {
    const view = toAutonomousSourcingPolicyView(
      seedPolicyFixture(),
      policyWeekTimeZone,
    );

    expect(view).toMatchObject({
      changedAt: "2026-11-19T16:56:36.000Z",
      isDefault: true,
      reason: null,
      versionNumber: 1,
    });
  });

  it("fails closed on a setting the policy lacks", () => {
    const policy = currentPolicyFixture();
    const settings: Record<string, number> = { ...policy.settings };
    delete settings.low_approval_cycle_count;

    expect(() =>
      toAutonomousSourcingPolicyView(
        { ...policy, settings },
        policyWeekTimeZone,
      ),
    ).toThrow("Missing policy setting.");
  });

  it("is frozen and serialisable", () => {
    const view = toAutonomousSourcingPolicyView(
      currentPolicyFixture(),
      policyWeekTimeZone,
    );

    expect(Object.isFrozen(view)).toBe(true);
    expect(Object.isFrozen(view.groups)).toBe(true);
    expect(Object.isFrozen(view.groups[0])).toBe(true);
    expect(Object.isFrozen(view.groups[0]?.rows)).toBe(true);
    expect(JSON.parse(JSON.stringify(view))).toEqual(view);
  });
});
