/**
 * PRO-659. The autonomous sourcing settings in force, as the Beta home shows them. The page
 * reads them and cannot change them: an operator changes a setting, with a reason, through a
 * command that no web path reaches.
 */

import type { MarketSignalRules } from "@provena/domain";

import type { AutonomousSourcingActor } from "./autonomous-sourcing.ts";

/** `migration` is the seeded version; `operator` is one an operator wrote. */
export type AutonomousSourcingPolicyOrigin = "migration" | "operator";

export type AutonomousSourcingCurrentPolicy = Readonly<{
  policyVersionId: string;
  versionNumber: number;
  origin: AutonomousSourcingPolicyOrigin;
  /** When the version was written. */
  changedAt: Date;
  /**
   * The operator's free-text reason, 1 to 1000 characters; null for the seeded version. Plain
   * text: never markup, and never logged.
   */
  reason: string | null;
  /** Every whole-number setting by column name, in the unit the column stores. */
  settings: Readonly<Record<string, number>>;
  /** Every on-or-off setting by column name. */
  switchSettings: Readonly<Record<string, boolean>>;
  /** Every calendar-day setting by column name, as `YYYY-MM-DD`; null while unset. */
  dateSettings: Readonly<Record<string, string | null>>;
  /** The market signal rules, read with the same reader the engine uses. */
  marketSignalRules: MarketSignalRules;
}>;

export interface AutonomousSourcingPolicyPort {
  loadAutonomousSourcingPolicy: (
    actor: AutonomousSourcingActor,
  ) => Promise<
    | Readonly<{ outcome: "loaded"; policy: AutonomousSourcingCurrentPolicy }>
    | Readonly<{ outcome: "actor_forbidden" }>
  >;
}

export async function loadAutonomousSourcingPolicy(
  port: Pick<AutonomousSourcingPolicyPort, "loadAutonomousSourcingPolicy">,
  actor: AutonomousSourcingActor,
) {
  return port.loadAutonomousSourcingPolicy(actor);
}
