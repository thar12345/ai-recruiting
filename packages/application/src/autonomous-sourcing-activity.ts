/**
 * PRO-651. What a Role's autonomous sourcing did and cost, and the Member's door that
 * sets the Role's monthly cap. The page reads a Role's cycles with their stored counts
 * and cost, and what the Role spent this UTC month by source. Every cost line carries
 * what the cap counted, the part of it whose real cost is known and how many paid calls
 * have no known cost, so an unknown cost is never read as zero.
 *
 * The cap door applies the engine's own pause decision in PostgreSQL: a cap below what
 * the Role has spent pauses it as `monthly_cap_reached`, a raised cap clears that pause,
 * and the cron's sweep that follows finds nothing to change. The domain package holds
 * the cap bounds, which this module checks before the port is reached.
 */

import {
  autonomousSourcingMonthlyCapBoundsUsd,
  usdToMicroUsd,
  type AutonomousSourcingCostPart,
  type AutonomousSourcingCycleTrigger,
  type AutonomousSourcingMonthlyCapOutcome,
  type AutonomousSourcingOutsideCycleSpendKind,
} from "@provena/domain";

import type {
  AutonomousSourcingCycleStatus,
  AutonomousSourcingStopReason,
} from "./autonomous-sourcing-cycle.ts";
import type {
  AutonomousSourcingActor,
  AutonomousSourcingPauseReason,
} from "./autonomous-sourcing.ts";

/** What a cycle spent, in the two kinds the cap counts. */
export type AutonomousSourcingCycleSpend = Readonly<{
  /** `cycles.cost_micro_usd`: the search cost plus the agent cost. */
  chargedMicroUsd: number;
  exa: AutonomousSourcingCostPart;
  ai: AutonomousSourcingCostPart;
  /** Paid calls whose cost is not recorded yet. */
  callsInFlight: number;
}>;

export type AutonomousSourcingActivityCycle = Readonly<{
  cycleId: string;
  cycleNumber: number;
  status: AutonomousSourcingCycleStatus;
  trigger: AutonomousSourcingCycleTrigger;
  stopReason: AutonomousSourcingStopReason | null;
  /** A closed code, set only on a failed cycle. */
  failureReason: string | null;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  counts: Readonly<{
    companiesPlanned: number;
    searched: number;
    profilesFound: number;
    judged: number;
    queued: number;
    /** Results the judge turned away that were drawn into the reject sample. */
    rejectSamples: number;
    /** Results a Member can still decide. */
    waiting: number;
    /** Current approvals, a changed mind counted once, the sample included. */
    approved: number;
    rejected: number;
  }>;
  spend: AutonomousSourcingCycleSpend;
}>;

/** The status of a build, a lookup or a learning run: each kind uses the ones its own table allows. */
export type AutonomousSourcingOutsideCycleSpendStatus =
  | "queued"
  | "researching"
  | "confirming"
  | "completed"
  | "failed"
  | "dispatching"
  | "resolved"
  | "unresolved"
  | "ambiguous"
  | "interrupted"
  | "not_sent"
  | "drafting"
  | "superseded";

/** Spend outside cycles, this month: a target list build, a Member company check or a learning run. */
export type AutonomousSourcingOutsideCycleSpendRow = Readonly<{
  kind: AutonomousSourcingOutsideCycleSpendKind;
  id: string;
  createdAt: Date;
  status: AutonomousSourcingOutsideCycleSpendStatus;
  exa: AutonomousSourcingCostPart | null;
  ai: AutonomousSourcingCostPart | null;
}>;

/** One source of the month's spend. A source with one kind of cost carries null for the other. */
export type AutonomousSourcingMonthPart = Readonly<{
  count: number;
  exa: AutonomousSourcingCostPart | null;
  ai: AutonomousSourcingCostPart | null;
}>;

export type AutonomousSourcingActivityView = Readonly<{
  settings: Readonly<{
    /** False for a Role that was never switched on: it has no row to hold a cap. */
    hasSettings: boolean;
    enabled: boolean;
    /** 0 for a Role that was never switched on. The cap door compares against it. */
    lockVersion: number;
    pauseReason: AutonomousSourcingPauseReason | null;
    /** The Role's own cap, or null for the policy's. */
    monthlyCapMicroUsd: number | null;
    policyMonthlyCapMicroUsd: number;
    effectiveCapMicroUsd: number;
  }>;
  month: Readonly<{
    startsAt: Date;
    /** The first instant of the next UTC month, when the month's spend starts again. */
    resetsAt: Date;
    /** The number every paid door reads. The parts add up to exactly this. */
    spentMicroUsd: number;
    /** What the Role holds against the cap for calls paid for and not yet recorded. */
    inFlightMicroUsd: number;
    /** The sweep's own predicate: one more lookup would pass the cap. */
    capReached: boolean;
    parts: Readonly<{
      cycles: AutonomousSourcingMonthPart;
      targetListBuilds: AutonomousSourcingMonthPart;
      companyChecks: AutonomousSourcingMonthPart;
      learningRuns: AutonomousSourcingMonthPart;
    }>;
  }>;
  /** Newest first, at most 100. */
  cycles: readonly AutonomousSourcingActivityCycle[];
  cyclesTruncated: boolean;
  /** This month, newest first, at most 100. */
  other: readonly AutonomousSourcingOutsideCycleSpendRow[];
  otherTruncated: boolean;
}>;

export type LoadAutonomousSourcingActivityPortResult =
  | Readonly<{ outcome: "loaded"; view: AutonomousSourcingActivityView }>
  | Readonly<{ outcome: "actor_forbidden" }>
  | Readonly<{ outcome: "role_not_found" }>;

export type SetAutonomousSourcingMonthlyCapCommand = AutonomousSourcingActor &
  Readonly<{
    roleId: string;
    /** In millionths of a US dollar; null for the policy's cap. */
    monthlyCapMicroUsd: number | null;
    /** The lock version of the settings the page was drawn from. */
    expectedLockVersion: number;
    idempotencyKey: string;
    correlationId: string;
  }>;

export type SetAutonomousSourcingMonthlyCapResult = Readonly<{
  outcome: AutonomousSourcingMonthlyCapOutcome;
  /** The cap after the command, or as the refusal found it. */
  monthlyCapMicroUsd: number | null;
  effectiveCapMicroUsd: number | null;
  /** The pause the Role holds after the command. */
  pauseReason: AutonomousSourcingPauseReason | null;
  /** True when the cap is reached but a cycle or build is open, so the pause waits for it. */
  pauseDeferred: boolean;
  lockVersion: number | null;
  wasReplayed: boolean;
}>;

export interface AutonomousSourcingActivityPort {
  loadAutonomousSourcingActivity: (
    actor: AutonomousSourcingActor,
    roleId: string,
  ) => Promise<LoadAutonomousSourcingActivityPortResult>;
  /**
   * Sets the Role's monthly cap and applies the engine's pause decision: a cap below
   * what the Role has spent pauses it, a raised cap clears the pause. It opens no cycle.
   */
  setAutonomousSourcingMonthlyCap: (
    command: SetAutonomousSourcingMonthlyCapCommand,
  ) => Promise<SetAutonomousSourcingMonthlyCapResult>;
}

export async function loadAutonomousSourcingActivity(
  port: Pick<AutonomousSourcingActivityPort, "loadAutonomousSourcingActivity">,
  actor: AutonomousSourcingActor,
  roleId: string,
) {
  return port.loadAutonomousSourcingActivity(actor, roleId);
}

const refusedCap: SetAutonomousSourcingMonthlyCapResult = Object.freeze({
  effectiveCapMicroUsd: null,
  lockVersion: null,
  monthlyCapMicroUsd: null,
  outcome: "invalid_request",
  pauseDeferred: false,
  pauseReason: null,
  wasReplayed: false,
});

/**
 * A cap is the policy's (null) or a whole number of dollars within the domain's bounds,
 * in millionths. Anything else is refused here and never reaches the database.
 */
export function isValidAutonomousSourcingMonthlyCapMicroUsd(
  value: number | null,
): boolean {
  if (value === null) return true;
  return (
    Number.isSafeInteger(value) &&
    value % usdToMicroUsd(1) === 0 &&
    value >= usdToMicroUsd(autonomousSourcingMonthlyCapBoundsUsd.min) &&
    value <= usdToMicroUsd(autonomousSourcingMonthlyCapBoundsUsd.max)
  );
}

export async function setAutonomousSourcingMonthlyCap(
  port: Pick<AutonomousSourcingActivityPort, "setAutonomousSourcingMonthlyCap">,
  command: SetAutonomousSourcingMonthlyCapCommand,
): Promise<SetAutonomousSourcingMonthlyCapResult> {
  if (
    !isValidAutonomousSourcingMonthlyCapMicroUsd(command.monthlyCapMicroUsd) ||
    !Number.isSafeInteger(command.expectedLockVersion) ||
    command.expectedLockVersion < 0
  ) {
    return refusedCap;
  }
  return port.setAutonomousSourcingMonthlyCap(command);
}
