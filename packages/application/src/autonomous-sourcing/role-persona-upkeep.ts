import type {
  AutonomousSourcingPersonaRewriteReasonCode,
  AutonomousSourcingPersonaRunFeedbackOutcome,
  AutonomousSourcingReviewReasonCode,
  AutonomousSourcingRolePersonaStatNumbers,
  AutonomousSourcingRolePersonaRetireReason,
  AutonomousSourcingRolePersonaStatsOutcome,
  AutonomousSourcingRolePersonaStatus,
  AutonomousSourcingRolePersonaUpkeepAction,
  AutonomousSourcingRolePersonaUpkeepDecision,
  AutonomousSourcingRolePersonaUpkeepOutcome,
  AutonomousSourcingRolePersonaUpkeepReason,
  AutonomousSourcingRolePersonaUpkeepRunOutcome,
  AutonomousSourcingRolePersonaVersionOrigin,
} from "@provena/domain";

import type { AutonomousSourcingActor } from "../autonomous-sourcing.ts";
import { isUuid } from "../agent-conversation.ts";

/**
 * The persona upkeep as the application sees it. Before a role_personas round plans its searches, one
 * worker door decides what the Role's personas need under the Role's lock: it retires the persona
 * the Members keep turning away, marks one that has nothing new to find as exhausted, and asks for
 * the persona writer when a reason holds, in the same transaction, recording every reason and the
 * feedback it froze for that run. The command only calls that door once per cycle and says what the
 * round must do next. Everything here is an id, a closed code or a count: a note, a profile and a
 * persona's text never travel through it.
 */

/** How many of a quick pick's rejects there were, for one persona version. */
export type AutonomousSourcingRolePersonaRejectReasonCount = Readonly<{
  code: AutonomousSourcingReviewReasonCode;
  count: number;
}>;

/** A reject cluster of one version: `rejects` of its `ofRejects` carry the code. */
export type AutonomousSourcingRolePersonaCluster = Readonly<{
  code: AutonomousSourcingPersonaRewriteReasonCode;
  rejects: number;
  ofRejects: number;
}>;

/** What the writer is told about one persona that was active when the upkeep ran. */
export type AutonomousSourcingPersonaRunFeedbackPersona = Readonly<{
  personaId: string;
  versionId: string;
  action: AutonomousSourcingRolePersonaUpkeepAction;
  held: boolean;
  numbers: AutonomousSourcingRolePersonaStatNumbers;
  /** Every quick pick that was used, most frequent first. */
  rejectReasons: readonly AutonomousSourcingRolePersonaRejectReasonCount[];
  clusters: readonly AutonomousSourcingRolePersonaCluster[];
}>;

/** The feedback frozen for one persona run: the reasons it was asked for and each persona's numbers. */
export type AutonomousSourcingPersonaRunFeedback = Readonly<{
  upkeepId: string;
  reasons: readonly AutonomousSourcingRolePersonaUpkeepReason[];
  personas: readonly AutonomousSourcingPersonaRunFeedbackPersona[];
}>;

export type LoadAutonomousSourcingPersonaRunFeedbackResult =
  | Readonly<{
      outcome: "loaded";
      feedback: AutonomousSourcingPersonaRunFeedback;
    }>
  | Readonly<{
      outcome: Exclude<AutonomousSourcingPersonaRunFeedbackOutcome, "loaded">;
    }>;

export type ApplyAutonomousSourcingRolePersonaUpkeepPortCommand = Readonly<{
  cycleId: string;
  correlationId: string;
}>;

export type AutonomousSourcingRolePersonaUpkeepCounts = Readonly<{
  retired: number;
  flagged: number;
  exhausted: number;
}>;

export type ApplyAutonomousSourcingRolePersonaUpkeepPortResult =
  | Readonly<{
      outcome: "applied" | "replayed";
      upkeepId: string;
      decision: AutonomousSourcingRolePersonaUpkeepDecision;
      reasons: readonly AutonomousSourcingRolePersonaUpkeepReason[];
      /** The persona run the upkeep asked for; null for a reuse and when another run was writing. */
      personaRunId: string | null;
      runOutcome: AutonomousSourcingRolePersonaUpkeepRunOutcome | null;
      counts: AutonomousSourcingRolePersonaUpkeepCounts;
    }>
  | Readonly<{
      outcome: Exclude<
        AutonomousSourcingRolePersonaUpkeepOutcome,
        "applied" | "replayed"
      >;
    }>;

/** The worker's doors of the upkeep. */
export interface AutonomousSourcingRolePersonaUpkeepPort {
  /**
   * Decides the cycle's persona upkeep once, under the Role's lock, and asks for the writer in the
   * same transaction when a reason holds. A repeat returns the stored decision and writes nothing.
   */
  applyAutonomousSourcingRolePersonaUpkeep: (
    command: ApplyAutonomousSourcingRolePersonaUpkeepPortCommand,
  ) => Promise<ApplyAutonomousSourcingRolePersonaUpkeepPortResult>;
  /** Reads the feedback frozen for a persona run. Writes nothing. */
  loadAutonomousSourcingPersonaRunFeedback: (
    runId: string,
  ) => Promise<LoadAutonomousSourcingPersonaRunFeedbackResult>;
}

export type RunAutonomousSourcingRolePersonaUpkeepCommand = Readonly<{
  cycleId: string;
  correlationId: string;
}>;

/**
 * What a round does next. `reused`: plan at once, nothing was asked of the writer. `writing_requested`:
 * a run was queued for this round, and the round waits for it to end before planning.
 * `writer_busy`: another run was already writing, so none was linked, and the round waits for that
 * one. `replayed`: the cycle's upkeep had been decided already; `decision` and `runOutcome` say
 * which of the three it was.
 */
export type RunAutonomousSourcingRolePersonaUpkeepResult =
  | Readonly<{
      outcome: "reused" | "writing_requested" | "writer_busy" | "replayed";
      upkeepId: string;
      decision: AutonomousSourcingRolePersonaUpkeepDecision;
      reasons: readonly AutonomousSourcingRolePersonaUpkeepReason[];
      personaRunId: string | null;
      runOutcome: AutonomousSourcingRolePersonaUpkeepRunOutcome | null;
      counts: AutonomousSourcingRolePersonaUpkeepCounts;
    }>
  | Readonly<{
      outcome:
        | "not_enabled"
        | Exclude<
            AutonomousSourcingRolePersonaUpkeepOutcome,
            "applied" | "replayed"
          >;
    }>;

/**
 * Runs a cycle's persona upkeep for the round job. Bad ids are refused and a closed gate answers
 * `not_enabled`, both before any door is called, as the other persona steps do.
 */
export async function runAutonomousSourcingRolePersonaUpkeep(
  dependencies: Readonly<{
    doors: Pick<
      AutonomousSourcingRolePersonaUpkeepPort,
      "applyAutonomousSourcingRolePersonaUpkeep"
    >;
    rolePersonasEnabled: boolean;
  }>,
  command: RunAutonomousSourcingRolePersonaUpkeepCommand,
): Promise<RunAutonomousSourcingRolePersonaUpkeepResult> {
  if (!isUuid(command.cycleId) || !isUuid(command.correlationId)) {
    return Object.freeze({ outcome: "invalid_request" });
  }
  if (!dependencies.rolePersonasEnabled) {
    return Object.freeze({ outcome: "not_enabled" });
  }
  const applied =
    await dependencies.doors.applyAutonomousSourcingRolePersonaUpkeep({
      correlationId: command.correlationId,
      cycleId: command.cycleId,
    });
  if (applied.outcome !== "applied" && applied.outcome !== "replayed") {
    return Object.freeze({ outcome: applied.outcome });
  }
  let outcome: "reused" | "writing_requested" | "writer_busy" | "replayed";
  if (applied.outcome === "replayed") outcome = "replayed";
  else if (applied.decision === "reuse") outcome = "reused";
  else if (applied.runOutcome === "run_open") outcome = "writer_busy";
  else outcome = "writing_requested";
  return Object.freeze({
    counts: applied.counts,
    decision: applied.decision,
    outcome,
    personaRunId: applied.personaRunId,
    reasons: applied.reasons,
    runOutcome: applied.runOutcome,
    upkeepId: applied.upkeepId,
  });
}

/** One version of a persona with its own numbers. */
export type AutonomousSourcingRolePersonaVersionStats = Readonly<{
  versionId: string;
  versionNumber: number;
  origin: AutonomousSourcingRolePersonaVersionOrigin;
  createdAt: string;
  numbers: AutonomousSourcingRolePersonaStatNumbers;
  rejectReasons: readonly AutonomousSourcingRolePersonaRejectReasonCount[];
  clusters: readonly AutonomousSourcingRolePersonaCluster[];
}>;

/** One persona with its totals over its versions and each version's own numbers. */
export type AutonomousSourcingRolePersonaStats = Readonly<{
  personaId: string;
  status: AutonomousSourcingRolePersonaStatus;
  retiredReason: AutonomousSourcingRolePersonaRetireReason | null;
  held: boolean;
  /** Its last round found nothing new at its current version; the planner gives it no search. */
  exhausted: boolean;
  /** Its current version is below the approval bar under the current policy. */
  lowApproval: boolean;
  /** Held and below the bar: the upkeep leaves it alone and the Member is told. */
  flagged: boolean;
  totals: AutonomousSourcingRolePersonaStatNumbers;
  versions: readonly AutonomousSourcingRolePersonaVersionStats[];
}>;

export type LoadAutonomousSourcingRolePersonaStatsResult =
  | Readonly<{
      outcome: "loaded";
      personas: readonly AutonomousSourcingRolePersonaStats[];
    }>
  | Readonly<{
      outcome: Exclude<AutonomousSourcingRolePersonaStatsOutcome, "loaded">;
    }>;

/** The web's door of the numbers. */
export interface AutonomousSourcingRolePersonaStatsReadPort {
  /** Reads every persona of a role_personas Role with its numbers. Locks nothing, writes nothing. */
  loadAutonomousSourcingRolePersonaStats: (
    actor: AutonomousSourcingActor,
    roleId: string,
  ) => Promise<LoadAutonomousSourcingRolePersonaStatsResult>;
}

export async function loadAutonomousSourcingRolePersonaStats(
  port: Pick<
    AutonomousSourcingRolePersonaStatsReadPort,
    "loadAutonomousSourcingRolePersonaStats"
  >,
  actor: AutonomousSourcingActor,
  roleId: string,
): Promise<LoadAutonomousSourcingRolePersonaStatsResult> {
  if (!isUuid(actor.actorMemberId) || !isUuid(actor.actorAuthUserId)) {
    return Object.freeze({ outcome: "actor_forbidden" });
  }
  if (!isUuid(roleId)) return Object.freeze({ outcome: "role_not_found" });
  return port.loadAutonomousSourcingRolePersonaStats(actor, roleId);
}
