/**
 * PRO-646. A Role's learnings: a short numbered list of lessons the engine keeps
 * for the Role, written by the learning agent or by a Member. A Member reads the
 * list and saves the whole list again with a line added, changed or deleted; the
 * save writes one version, or says the list changed since it was read.
 *
 * The command normalises every line, refuses a blank, an over-long or a repeated
 * line, and screens every line for protected attributes before the database is
 * called. The database cannot run the screen, so a refusal here never reaches it
 * and nothing in the database is a substitute for it.
 */

import { autonomousSourcingProtectedAttributeCategory } from "@provena/contracts";
import {
  autonomousSourcingLearningLinesCeiling,
  validateAutonomousSourcingLearningLines,
  type AutonomousSourcingLearningExampleKind,
  type AutonomousSourcingLearningOriginKind,
  type AutonomousSourcingLearningSource,
  type AutonomousSourcingProtectedAttributeCategory,
  type AutonomousSourcingReviewDecision,
  type AutonomousSourcingReviewReasonCode,
  type AutonomousSourcingVerdict,
} from "@provena/domain";

import type { AutonomousSourcingActor } from "./autonomous-sourcing.ts";

/**
 * What a learning cites: what the Member decided and why, never who the person
 * was. There is no name, profile or link.
 */
export type AutonomousSourcingLearningDecision = Readonly<{
  decisionId: string;
  decision: AutonomousSourcingReviewDecision;
  quickPicks: readonly AutonomousSourcingReviewReasonCode[];
  /** Member-typed free text; it can name people. */
  note: string | null;
  decidedAt: Date;
  judgeVerdict: AutonomousSourcingVerdict | null;
  /** True when a later decision changed the Member's mind about the same result. */
  superseded: boolean;
}>;

export type AutonomousSourcingLearningLine = Readonly<{
  lineId: string;
  stableKey: string;
  /** Zero-based position in the list. */
  ordinal: number;
  text: string;
  originKind: AutonomousSourcingLearningOriginKind;
  /** The line of the version before this one was edited from, or null. */
  editedFromLineId: string | null;
  /** The Member who wrote or last changed the text; null for an agent line. */
  createdByName: string | null;
  decisions: readonly AutonomousSourcingLearningDecision[];
}>;

export type AutonomousSourcingLearningExample = Readonly<{
  decisionId: string;
  kind: AutonomousSourcingLearningExampleKind;
  ordinal: number;
}>;

export type AutonomousSourcingLearningsView = Readonly<{
  /** Null for a Role that has no learnings yet. */
  versionId: string | null;
  versionNumber: number | null;
  /** 0 for a Role that has no learnings yet. The save compares and sends it back. */
  lockVersion: bigint;
  source: AutonomousSourcingLearningSource | null;
  createdAt: Date | null;
  /** The Member who saved the version; null for an agent version. */
  createdByName: string | null;
  /** The limits in force now, from the current policy. */
  limits: Readonly<{ lines: number; examples: number; lineMaxLength: number }>;
  lines: readonly AutonomousSourcingLearningLine[];
  examples: readonly AutonomousSourcingLearningExample[];
}>;

export type LoadAutonomousSourcingLearningsPortResult =
  | Readonly<{ outcome: "loaded"; view: AutonomousSourcingLearningsView }>
  | Readonly<{ outcome: "actor_forbidden" }>
  | Readonly<{ outcome: "role_not_found" }>;

/** One line of the list a Member saves. */
export type AutonomousSourcingLearningEditLine = Readonly<{
  /** The line of the version the Member read this one comes from, or null for a new line. */
  sourceLineId: string | null;
  text: string;
}>;

export type EditAutonomousSourcingLearningsCommand = AutonomousSourcingActor &
  Readonly<{
    roleId: string;
    /** The version the Member read; null for a Role that had none. */
    expectedVersionId: string | null;
    /** The lock version the Member read; 0 for a Role that had none. */
    expectedLockVersion: bigint;
    /** The whole list as the Member wants it, in order. */
    lines: readonly AutonomousSourcingLearningEditLine[];
    idempotencyKey: string;
    correlationId: string;
  }>;

export type EditAutonomousSourcingLearningsPortOutcome =
  | "edited"
  | "replayed"
  | "unchanged"
  | "stale"
  | "too_many_lines"
  | "actor_forbidden"
  | "invalid_request"
  | "role_not_found"
  | "idempotency_conflict";

/**
 * What the door answered. The version, number and lock version are the ones now in
 * force, and null when the outcome was decided before they were read.
 */
export type EditAutonomousSourcingLearningsPortResult = Readonly<{
  outcome: EditAutonomousSourcingLearningsPortOutcome;
  versionId: string | null;
  versionNumber: number | null;
  lockVersion: bigint | null;
  /** The policy's line limit; set whenever the door got as far as reading it. */
  lineLimit: number | null;
  wasReplayed: boolean;
}>;

export type AutonomousSourcingLearningProtectedFinding = Readonly<{
  /** Zero-based position in the list as sent. */
  index: number;
  category: AutonomousSourcingProtectedAttributeCategory;
}>;

export type EditAutonomousSourcingLearningsResult =
  | Readonly<{
      outcome: "protected_attribute";
      /** Every line that names a protected attribute, in list order. */
      findings: readonly AutonomousSourcingLearningProtectedFinding[];
    }>
  | Readonly<{ outcome: "empty_line" | "line_too_long"; index: number }>
  | Readonly<{
      outcome: "duplicate_line";
      index: number;
      firstIndex: number;
    }>
  | Readonly<{ outcome: "too_many_lines"; limit: number }>
  | Readonly<{
      outcome: Exclude<
        EditAutonomousSourcingLearningsPortOutcome,
        "too_many_lines"
      >;
      versionId: string | null;
      versionNumber: number | null;
      lockVersion: bigint | null;
      wasReplayed: boolean;
    }>;

export interface AutonomousSourcingLearningsPort {
  loadAutonomousSourcingLearnings: (
    actor: AutonomousSourcingActor,
    roleId: string,
  ) => Promise<LoadAutonomousSourcingLearningsPortResult>;
  /**
   * Saves the whole list as the Role's next version. A list that equals the
   * current one answers `unchanged` and one that was read before another save
   * answers `stale`; neither writes. A line kept from an agent version stays the
   * agent's, a line the Member changes becomes theirs and keeps its citations,
   * and a line left out is recorded as deleted.
   */
  editAutonomousSourcingLearnings: (
    command: EditAutonomousSourcingLearningsCommand,
  ) => Promise<EditAutonomousSourcingLearningsPortResult>;
}

export async function loadAutonomousSourcingLearnings(
  port: Pick<
    AutonomousSourcingLearningsPort,
    "loadAutonomousSourcingLearnings"
  >,
  actor: AutonomousSourcingActor,
  roleId: string,
) {
  return port.loadAutonomousSourcingLearnings(actor, roleId);
}

/**
 * Normalises and checks the list, screens every line, and only then calls the
 * port. A line that fails the screen is a refusal for the whole save: nothing is
 * written and the database is not called.
 */
export async function editAutonomousSourcingLearnings(
  port: Pick<
    AutonomousSourcingLearningsPort,
    "editAutonomousSourcingLearnings"
  >,
  command: EditAutonomousSourcingLearningsCommand,
): Promise<EditAutonomousSourcingLearningsResult> {
  // The policy's line limit is the door's to apply; the ceiling is what no
  // policy can raise.
  const checked = validateAutonomousSourcingLearningLines(
    command.lines.map((line) => line.text),
    autonomousSourcingLearningLinesCeiling,
  );
  if (checked.outcome !== "ok") {
    return checked;
  }

  const findings: AutonomousSourcingLearningProtectedFinding[] = [];
  for (const [index, text] of checked.lines.entries()) {
    const category = autonomousSourcingProtectedAttributeCategory(text);
    if (category !== null) {
      findings.push({ index, category });
    }
  }
  if (findings.length > 0) {
    return { outcome: "protected_attribute", findings };
  }

  const answered = await port.editAutonomousSourcingLearnings({
    ...command,
    lines: command.lines.map((line, index) => ({
      sourceLineId: line.sourceLineId,
      text: checked.lines[index]!,
    })),
  });
  if (answered.outcome === "too_many_lines") {
    return {
      outcome: "too_many_lines",
      limit: answered.lineLimit ?? autonomousSourcingLearningLinesCeiling,
    };
  }
  return {
    outcome: answered.outcome,
    versionId: answered.versionId,
    versionNumber: answered.versionNumber,
    lockVersion: answered.lockVersion,
    wasReplayed: answered.wasReplayed,
  };
}
