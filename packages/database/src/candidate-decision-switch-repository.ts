import {
  candidateDecisionSwitchesMaximumResultIds,
  candidateDecisionSwitchUnavailableReasons,
} from "@provena/application";
import type {
  CandidateDecisionSwitchCommand,
  CandidateDecisionSwitchPort,
  CandidateDecisionSwitchReceipt,
  CandidateDecisionSwitchRow,
  CandidateDecisionSwitchUnavailableReason,
  LoadCandidateDecisionSwitchesCommand,
  LoadCandidateDecisionSwitchesOutcome,
  SwitchReviewedCandidateToApprovedCommand,
  SwitchReviewedCandidateToApprovedOutcome,
  SwitchReviewedCandidateToRejectedCommand,
  SwitchReviewedCandidateToRejectedOutcome,
} from "@provena/application";
import {
  validateCandidateReviewApprovalReason,
  validateCandidateReviewRejectionReasons,
} from "@provena/domain";

import {
  correctionsJson,
  correctionsValid,
  decisionReceipt,
  rejectionReasonsJson,
} from "./candidate-review-repository.ts";

/**
 * Adapts the PRO-527 switch doors to the application port. Every key of what a
 * door returns is checked exactly, so a database revision this adapter was not
 * written for is refused rather than half-read. A refusal the doors cannot
 * give is refused too.
 */
export type CandidateDecisionSwitchQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const lockVersionPattern = /^(0|[1-9]\d*)$/u;
const maximumLockVersion = BigInt("9223372036854775807");

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isUuid = (value: unknown): value is string =>
  typeof value === "string" && canonicalUuidPattern.test(value);
const isLockVersion = (value: unknown): value is string => {
  if (typeof value !== "string" || !lockVersionPattern.test(value))
    return false;
  try {
    return BigInt(value) <= maximumLockVersion;
  } catch {
    return false;
  }
};

/** The decide doors' refusals; a switch to approved gives these and no others. */
const approvedRefusals: ReadonlySet<string> = new Set([
  "invalid_request",
  "actor_forbidden",
  "not_found",
  "idempotency_conflict",
  "role_inactive",
  "role_brain_not_approved",
  "run_not_finished",
  "run_superseded",
  "evidence_conflict",
  "state_conflict",
  "ineligible",
  "suppressed",
  "reason_required",
  "reason_invalid",
  "reason_too_long",
]);
/** A switch to rejected adds the stale Role Brain reason and the published
 * Candidacy. */
const rejectedRefusals: ReadonlySet<string> = new Set([
  ...approvedRefusals,
  "reason_stale",
  "candidate_published",
]);

const loadRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "role_not_found",
  "run_not_found",
  "invalid_request",
]);
const unavailableReasons: ReadonlySet<unknown> = new Set(
  candidateDecisionSwitchUnavailableReasons,
);
const loadQueryKeys = ["outcome", "rowJson"] as const;
const switchRowKeys = [
  "action",
  "candidacyLockVersion",
  "resultId",
  "reviewActionId",
  "switchable",
  "unavailableReason",
] as const;

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

/** Shape and value checks shared by both switch commands. The doors re-check
 * every fence; this keeps a value they would call invalid_request, or that is
 * not a version 5 decision context, from reaching a call. */
function commandWellFormed(command: CandidateDecisionSwitchCommand): boolean {
  return (
    [
      command.actorMemberId,
      command.actorAuthUserId,
      command.roleId,
      command.runId,
      command.resultId,
      command.candidacyId,
      command.profileSnapshotId,
      command.strategyVersionId,
      command.expectedReviewActionId,
      command.idempotencyKey,
      command.correlationId,
    ].every(isUuid) &&
    isLockVersion(command.expectedLockVersion) &&
    isRecord(command.context) &&
    command.context.schemaVersion === 5 &&
    command.context.view === "pack_panel" &&
    command.context.source === "member" &&
    correctionsValid(command.criterionCorrections)
  );
}

function switchReceipt(
  value: unknown,
  command: CandidateDecisionSwitchCommand,
): CandidateDecisionSwitchReceipt | null {
  const base = decisionReceipt(value, command);
  if (base === null || !isRecord(value)) return null;
  const superseded = value.supersededReviewActionId;
  if (
    !isUuid(superseded) ||
    superseded.toLowerCase() === base.reviewActionId.toLowerCase() ||
    typeof value.criterionCorrectionCount !== "number"
  )
    return null;
  return Object.freeze({ ...base, supersededReviewActionId: superseded });
}

function readEnvelope(rows: unknown): readonly Record<string, unknown>[] {
  if (!Array.isArray(rows) || rows.length !== 1 || !isRecord(rows[0]))
    throw new Error("Invalid candidate decision switch result.");
  return rows as readonly Record<string, unknown>[];
}

function readSwitchRow(
  value: unknown,
  requested: ReadonlySet<string>,
): CandidateDecisionSwitchRow {
  if (!isRecord(value) || !hasExactKeys(value, switchRowKeys))
    throw new Error("Invalid candidate decision switch row.");
  const {
    action,
    candidacyLockVersion,
    resultId,
    reviewActionId,
    switchable,
    unavailableReason,
  } = value;
  if (
    !isUuid(resultId) ||
    !requested.has(resultId.toLowerCase()) ||
    !isUuid(reviewActionId) ||
    (action !== "approve" && action !== "reject") ||
    !isLockVersion(candidacyLockVersion) ||
    typeof switchable !== "boolean" ||
    (unavailableReason !== null &&
      !unavailableReasons.has(unavailableReason)) ||
    switchable !== (unavailableReason === null)
  )
    throw new Error("Invalid candidate decision switch row.");
  return Object.freeze({
    action,
    candidacyLockVersion,
    resultId,
    reviewActionId,
    switchable,
    unavailableReason:
      unavailableReason as CandidateDecisionSwitchUnavailableReason | null,
  });
}

function loadWellFormed(command: LoadCandidateDecisionSwitchesCommand) {
  return (
    isUuid(command.actorMemberId) &&
    isUuid(command.actorAuthUserId) &&
    isUuid(command.roleId) &&
    isUuid(command.runId) &&
    Array.isArray(command.resultIds) &&
    command.resultIds.length <= candidateDecisionSwitchesMaximumResultIds &&
    command.resultIds.every(isUuid)
  );
}

export function createCandidateDecisionSwitchRepository(
  execute: CandidateDecisionSwitchQueryExecutor,
  createError: () => Error = () =>
    new Error("Candidate decision switch database unavailable."),
): CandidateDecisionSwitchPort {
  return Object.freeze({
    async switchReviewedCandidateToApproved(
      command: SwitchReviewedCandidateToApprovedCommand,
    ): Promise<SwitchReviewedCandidateToApprovedOutcome> {
      try {
        const validatedReason = validateCandidateReviewApprovalReason({
          codes: command.reason.codes,
          catalogVersion: command.reason.catalogVersion,
          note: command.reason.note,
        });
        if (!commandWellFormed(command) || !validatedReason.ok)
          return Object.freeze({ outcome: "invalid_request" as const });
        const reason = validatedReason.value;
        const rows =
          await execute`select outcome,receipt_json as "receiptJson" from private.switch_reviewed_candidate_to_approved(${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,${command.roleId}::uuid,${command.runId}::uuid,${command.resultId}::uuid,${command.candidacyId}::uuid,${command.profileSnapshotId}::uuid,${command.strategyVersionId}::uuid,${command.expectedLockVersion}::bigint,${command.expectedReviewActionId}::uuid,${command.idempotencyKey}::uuid,${command.correlationId}::uuid,${JSON.stringify(command.context)}::jsonb,${reason.codes}::text[],${reason.catalogVersion}::integer,${reason.note}::text,${correctionsJson(command)}::jsonb)`;
        const [first] = readEnvelope(rows);
        if (first === undefined) throw new Error();
        if (first.outcome === "approved" || first.outcome === "replayed") {
          const receipt = switchReceipt(first.receiptJson, command);
          if (receipt === null) throw new Error();
          return Object.freeze({ outcome: first.outcome, receipt });
        }
        if (
          typeof first.outcome !== "string" ||
          !approvedRefusals.has(first.outcome) ||
          first.receiptJson !== null
        )
          throw new Error();
        return Object.freeze({
          outcome: first.outcome,
        }) as SwitchReviewedCandidateToApprovedOutcome;
      } catch {
        throw createError();
      }
    },
    async switchReviewedCandidateToRejected(
      command: SwitchReviewedCandidateToRejectedCommand,
    ): Promise<SwitchReviewedCandidateToRejectedOutcome> {
      try {
        const validatedReason = validateCandidateReviewRejectionReasons({
          reasons:
            command.reason.kind === "picked" ? command.reason.reasons : [],
          text:
            command.reason.kind === "picked"
              ? command.reason.note
              : command.reason.text,
        });
        if (
          !commandWellFormed(command) ||
          !validatedReason.ok ||
          validatedReason.value.kind !== command.reason.kind
        )
          return Object.freeze({ outcome: "invalid_request" as const });
        const reason = validatedReason.value;
        const rows =
          await execute`select outcome,receipt_json as "receiptJson" from private.switch_reviewed_candidate_to_rejected(${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,${command.roleId}::uuid,${command.runId}::uuid,${command.resultId}::uuid,${command.candidacyId}::uuid,${command.profileSnapshotId}::uuid,${command.strategyVersionId}::uuid,${command.expectedLockVersion}::bigint,${command.expectedReviewActionId}::uuid,${command.idempotencyKey}::uuid,${command.correlationId}::uuid,${rejectionReasonsJson(reason)}::jsonb,${reason.kind === "custom" ? reason.text : reason.note}::text,${JSON.stringify(command.context)}::jsonb,${correctionsJson(command)}::jsonb)`;
        const [first] = readEnvelope(rows);
        if (first === undefined) throw new Error();
        if (first.outcome === "rejected" || first.outcome === "replayed") {
          const receipt = switchReceipt(first.receiptJson, command);
          if (receipt === null) throw new Error();
          return Object.freeze({ outcome: first.outcome, receipt });
        }
        if (
          typeof first.outcome !== "string" ||
          !rejectedRefusals.has(first.outcome) ||
          first.receiptJson !== null
        )
          throw new Error();
        return Object.freeze({
          outcome: first.outcome,
        }) as SwitchReviewedCandidateToRejectedOutcome;
      } catch {
        throw createError();
      }
    },
    async loadCandidateDecisionSwitches(
      command: LoadCandidateDecisionSwitchesCommand,
    ): Promise<LoadCandidateDecisionSwitchesOutcome> {
      try {
        if (!loadWellFormed(command))
          return Object.freeze({ outcome: "invalid_request" as const });
        const rows =
          await execute`select outcome,row_json as "rowJson" from private.load_candidate_decision_switches(${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,${command.roleId}::uuid,${command.runId}::uuid,${command.resultIds}::uuid[])`;
        if (!Array.isArray(rows) || rows.length === 0)
          throw new Error("Empty candidate decision switch result.");
        for (const row of rows) {
          if (!isRecord(row) || !hasExactKeys(row, loadQueryKeys))
            throw new Error("Invalid candidate decision switch shape.");
        }
        const first = rows[0] as Record<string, unknown>;
        if (typeof first.outcome !== "string")
          throw new Error("Invalid candidate decision switch outcome.");
        if (first.outcome !== "loaded") {
          if (
            rows.length !== 1 ||
            !loadRefusals.has(first.outcome) ||
            first.rowJson !== null
          )
            throw new Error("Invalid candidate decision switch refusal.");
          return Object.freeze({
            outcome: first.outcome as Exclude<
              LoadCandidateDecisionSwitchesOutcome["outcome"],
              "loaded"
            >,
          });
        }
        if (first.rowJson !== null)
          throw new Error("The loaded marker carries a row.");
        const requested = new Set(
          command.resultIds.map((resultId) => resultId.toLowerCase()),
        );
        const seen = new Set<string>();
        const switchRows = rows.slice(1).map((row) => {
          const record = row as Record<string, unknown>;
          if (record.outcome !== "loaded")
            throw new Error("Invalid candidate decision switch envelope.");
          const switchRow = readSwitchRow(record.rowJson, requested);
          const key = switchRow.resultId.toLowerCase();
          if (seen.has(key))
            throw new Error("Repeated candidate decision switch row.");
          seen.add(key);
          return switchRow;
        });
        return Object.freeze({
          outcome: "loaded" as const,
          rows: Object.freeze(switchRows),
        });
      } catch {
        throw createError();
      }
    },
  });
}
