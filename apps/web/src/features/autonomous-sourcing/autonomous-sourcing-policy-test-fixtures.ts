import type { AutonomousSourcingCurrentPolicy } from "@provena/application";
import {
  autonomousSourcingPolicyDefaults,
  defaultMarketSignalRulesDocument,
} from "@provena/domain";

/** The time zone of the sending policy in the fixtures: the one the approval weeks are counted in. */
export const policyWeekTimeZone = "America/Chicago";

/** Every whole-number setting at the catalogue's value, for a fixture to move a few of. */
const wholeNumberSettings: Readonly<Record<string, number>> = Object.freeze(
  Object.fromEntries(
    Object.entries(autonomousSourcingPolicyDefaults).filter(
      (entry): entry is [string, number] => typeof entry[1] === "number",
    ),
  ),
);

/** The on-or-off and calendar-day settings at the catalogue's value. */
const switchSettings = Object.freeze({ move_read_enabled: true });
const dateSettings = Object.freeze({ autostart_roles_created_from: null });

/**
 * An operator's version 3. One setting of each unit is moved to a value no default has, so a test
 * can tell a shown value from a default: dollars, a small dollar amount, a percent, a count, days,
 * credits, a fade and a weight.
 */
export function currentPolicyFixture(
  overrides: Partial<AutonomousSourcingCurrentPolicy> = {},
): AutonomousSourcingCurrentPolicy {
  return Object.freeze({
    changedAt: new Date("2026-11-24T23:59:59.000Z"),
    marketSignalRules: Object.freeze({
      ...defaultMarketSignalRulesDocument,
      fadeMonths: Object.freeze({
        ...defaultMarketSignalRulesDocument.fadeMonths,
        layoffs: 18,
      }),
      weights: Object.freeze({ high: 90, low: 11, medium: 55 }),
    }),
    origin: "operator",
    policyVersionId: "00000000-0000-4000-8000-000000000302",
    reason: "Raise the cycle cap for the pilot Roles",
    settings: Object.freeze({
      ...wholeNumberSettings,
      cycle_cap_micro_usd: 80_000_000,
      market_backfill_reserve_credits: 3,
      market_dormant_after_days: 120,
      market_lookup_reserve_micro_usd: 7_500,
      monthly_role_cap_micro_usd: 600_500_000,
      profiles_per_company: 40,
      reject_sample_percent: 15,
    }),
    switchSettings,
    dateSettings,
    versionNumber: 3,
    ...overrides,
  });
}

/** The seeded version: the catalogue's values, no reason, written when the table was created. */
export function seedPolicyFixture(): AutonomousSourcingCurrentPolicy {
  return Object.freeze({
    changedAt: new Date("2026-11-19T16:56:36.000Z"),
    marketSignalRules: defaultMarketSignalRulesDocument,
    origin: "migration",
    policyVersionId: "a5000000-0000-4000-8000-000000000001",
    reason: null,
    settings: wholeNumberSettings,
    switchSettings,
    dateSettings,
    versionNumber: 1,
  });
}
