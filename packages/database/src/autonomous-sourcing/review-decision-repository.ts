import type {
  AutonomousSourcingReviewDecisionPort,
  DecideAutonomousSourcingResultCommand,
  DecideAutonomousSourcingResultResult,
  UndoAutonomousSourcingReviewDecisionCommand,
  UndoAutonomousSourcingReviewDecisionResult,
} from "@provena/application";
import {
  autonomousSourcingDecideOutcomes,
  autonomousSourcingReviewDecisions,
  autonomousSourcingReviewDwellMaxMs,
  autonomousSourcingReviewNoteMaxLength,
  autonomousSourcingReviewQueueSorts,
  autonomousSourcingReviewReasonCodes,
  autonomousSourcingUndoOutcomes,
  type AutonomousSourcingDecideOutcome,
} from "@provena/domain";

import {
  fail,
  normalizeUuidInput,
  readBoolean,
  readMember,
  readNullableUuid,
  readSingleRow,
} from "../triage-repository-values.ts";

export type AutonomousSourcingReviewDecisionQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * The doors answer a closed list of outcomes in rows of exact keys. A row of another shape, an
 * outcome this build does not know or an identifier where none belongs is refused, never half-read.
 */

const decideKeys = [
  "outcome",
  "decisionId",
  "candidacyId",
  "wasReplayed",
] as const;
const undoKeys = ["outcome", "undoDecisionId", "wasReplayed"] as const;

/** Answers that carry the new decision and, for an approval, its candidacy. */
const writtenOutcomes: readonly AutonomousSourcingDecideOutcome[] = [
  "approved",
  "rejected",
];
/**
 * Answers a Member can get again under the same key, because the door stores them: the two decisions
 * and the state-derived refusals it reaches after its locks.
 */
const storedOutcomes: readonly AutonomousSourcingDecideOutcome[] = [
  "approved",
  "rejected",
  "already_decided",
  "not_reviewable",
  "stale_card",
  "employer_excluded",
  "suppressed",
  "already_in_pipeline",
];

function readDecideRow(
  row: Readonly<Record<string, unknown>>,
): DecideAutonomousSourcingResultResult {
  const outcome = readMember(row.outcome, autonomousSourcingDecideOutcomes);
  const decisionId = readNullableUuid(row.decisionId);
  const candidacyId = readNullableUuid(row.candidacyId);
  const wasReplayed = readBoolean(row.wasReplayed);
  if (wasReplayed && !storedOutcomes.includes(outcome)) fail();
  // A decision names itself; an approval also names the candidacy it opened or reopened; the
  // refusal of a card somebody decided names the decision that holds it; no other answer names one.
  const namesDecision =
    writtenOutcomes.includes(outcome) || outcome === "already_decided";
  if ((decisionId !== null) !== namesDecision) fail();
  if ((candidacyId !== null) !== (outcome === "approved")) fail();
  return Object.freeze({ candidacyId, decisionId, outcome, wasReplayed });
}

function readUndoRow(
  row: Readonly<Record<string, unknown>>,
): UndoAutonomousSourcingReviewDecisionResult {
  const outcome = readMember(row.outcome, autonomousSourcingUndoOutcomes);
  const undoDecisionId = readNullableUuid(row.undoDecisionId);
  const wasReplayed = readBoolean(row.wasReplayed);
  if ((undoDecisionId !== null) !== (outcome === "undone")) fail();
  if (
    wasReplayed &&
    !(
      [
        "undone",
        "not_undoable",
        "superseded",
        "not_decider",
        "undo_window_closed",
        "candidate_published",
        "outreach_started",
        "state_conflict",
      ] as readonly string[]
    ).includes(outcome)
  ) {
    fail();
  }
  return Object.freeze({ outcome, undoDecisionId, wasReplayed });
}

function readActor(command: {
  actorAuthUserId: string;
  actorMemberId: string;
}): { authUserId: string; memberId: string } {
  const memberId = normalizeUuidInput(command.actorMemberId);
  const authUserId = normalizeUuidInput(command.actorAuthUserId);
  if (memberId === null || authUserId === null) fail();
  return { authUserId, memberId };
}

function requiredUuid(value: unknown): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) fail();
  return normalized;
}

/** The two web doors: decide a card in one call and take a decision back. */
export function createAutonomousSourcingReviewDecisionRepository(
  execute: AutonomousSourcingReviewDecisionQueryExecutor,
  createError: () => Error,
): AutonomousSourcingReviewDecisionPort {
  return Object.freeze({
    async decideAutonomousSourcingResult(
      command: DecideAutonomousSourcingResultCommand,
    ): Promise<DecideAutonomousSourcingResultResult> {
      try {
        const { authUserId, memberId } = readActor(command);
        if (
          !(autonomousSourcingReviewDecisions as readonly string[]).includes(
            command.decision,
          ) ||
          (command.queueSort !== null &&
            !(autonomousSourcingReviewQueueSorts as readonly string[]).includes(
              command.queueSort,
            )) ||
          !Array.isArray(command.quickPicks) ||
          command.quickPicks.some(
            (pick) =>
              !(
                autonomousSourcingReviewReasonCodes as readonly string[]
              ).includes(pick),
          ) ||
          (command.note !== null &&
            (typeof command.note !== "string" ||
              Array.from(command.note).length >
                autonomousSourcingReviewNoteMaxLength)) ||
          (command.dwellMs !== null &&
            (typeof command.dwellMs !== "number" ||
              !Number.isSafeInteger(command.dwellMs) ||
              command.dwellMs < 0 ||
              command.dwellMs > autonomousSourcingReviewDwellMaxMs))
        ) {
          throw new Error();
        }
        const roleId = requiredUuid(command.roleId);
        const resultId = requiredUuid(command.resultId);
        const judgementId = requiredUuid(command.judgementId);
        const willingnessReadId =
          command.willingnessReadId === null
            ? null
            : requiredUuid(command.willingnessReadId);
        const idempotencyKey = requiredUuid(command.idempotencyKey);
        const correlationId = requiredUuid(command.correlationId);
        const rows = await execute`
          select decided.outcome, decided.decision_id as "decisionId",
            decided.candidacy_id as "candidacyId", decided.was_replayed as "wasReplayed"
          from private.decide_autonomous_sourcing_result(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${resultId}::pg_catalog.uuid,
            ${command.decision}::pg_catalog.text, ${judgementId}::pg_catalog.uuid,
            ${willingnessReadId}::pg_catalog.uuid, ${command.queueSort}::pg_catalog.text,
            ${[...command.quickPicks]}::pg_catalog.text[], ${command.note}::pg_catalog.text,
            ${command.dwellMs}::pg_catalog.int4, ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid) as decided
        `;
        return readDecideRow(readSingleRow(rows, decideKeys));
      } catch {
        throw createError();
      }
    },
    async undoAutonomousSourcingReviewDecision(
      command: UndoAutonomousSourcingReviewDecisionCommand,
    ): Promise<UndoAutonomousSourcingReviewDecisionResult> {
      try {
        const { authUserId, memberId } = readActor(command);
        const roleId = requiredUuid(command.roleId);
        const decisionId = requiredUuid(command.decisionId);
        const idempotencyKey = requiredUuid(command.idempotencyKey);
        const correlationId = requiredUuid(command.correlationId);
        const rows = await execute`
          select undone.outcome, undone.undo_decision_id as "undoDecisionId",
            undone.was_replayed as "wasReplayed"
          from private.undo_autonomous_sourcing_review_decision(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${decisionId}::pg_catalog.uuid,
            ${idempotencyKey}::pg_catalog.uuid, ${correlationId}::pg_catalog.uuid) as undone
        `;
        return readUndoRow(readSingleRow(rows, undoKeys));
      } catch {
        throw createError();
      }
    },
  });
}
