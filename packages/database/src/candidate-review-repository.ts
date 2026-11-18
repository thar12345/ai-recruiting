import { criterionVerdictCorrectionVerdicts } from "@provena/application";
import {
  validateCandidateReviewApprovalReason,
  validateCandidateReviewRejectionReasons,
  type CandidateReviewRejectionReasons,
} from "@provena/domain";
import type {
  CandidateReviewPort,
  ApproveReviewedCandidateCommand,
  CandidateReviewDecisionCommand,
  CandidateApprovalReceipt,
  RejectReviewedCandidateCommand,
  CandidateRejectionReceipt,
  CandidateReviewRunSummary,
  LoadUnfinishedCandidateReviewRunsCommand,
} from "@provena/application";

import { readSourcingRunSources } from "./sourcing-run-sources.ts";

export type CandidateReviewQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const rec = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const id = (v: unknown) => (typeof v === "string" && uuid.test(v) ? v : null);
function valid(command: CandidateReviewDecisionCommand) {
  return (
    id(command.actorMemberId) &&
    id(command.actorAuthUserId) &&
    id(command.roleId) &&
    id(command.runId) &&
    id(command.resultId)
  );
}
/** The database validates the whole shape; this only keeps a value that is not
 * a version 1 to 5 object from reaching the call, because the database package
 * cannot import the contracts that define it. Version 3 is a decision made
 * from a card in the sourcing chat, 4 adds its source, and 5 is a decision made
 * in the pack side panel. */
const contextValid = (value: unknown) =>
  rec(value) &&
  (value.schemaVersion === 1 ||
    value.schemaVersion === 2 ||
    value.schemaVersion === 3 ||
    value.schemaVersion === 4 ||
    value.schemaVersion === 5);
const correctionVerdicts: ReadonlySet<unknown> = new Set(
  criterionVerdictCorrectionVerdicts,
);
export const correctionsMaximum = 12;
const correctionNoteMaximum = 2000;
/** The database re-checks every correction against the evaluation it fences
 * the decision to; this keeps a malformed array, which it would call
 * invalid_request anyway, from reaching the call. */
export function correctionsValid(value: unknown): boolean {
  if (!Array.isArray(value) || value.length > correctionsMaximum) return false;
  const seen = new Set<string>();
  for (const correction of value) {
    if (!rec(correction)) return false;
    const criterion = id(correction.criterionEvaluationId);
    if (
      criterion === null ||
      seen.has(criterion.toLowerCase()) ||
      !correctionVerdicts.has(correction.humanVerdict) ||
      (correction.note !== null &&
        (typeof correction.note !== "string" ||
          correction.note.trim() === "" ||
          Array.from(correction.note).length > correctionNoteMaximum))
    )
      return false;
    seen.add(criterion.toLowerCase());
  }
  return true;
}
/** Only the three keys the database accepts, in a fixed order. */
export const correctionsJson = (
  command: Pick<CandidateReviewDecisionCommand, "criterionCorrections">,
) =>
  JSON.stringify(
    command.criterionCorrections.map((correction) => ({
      criterionEvaluationId: correction.criterionEvaluationId,
      humanVerdict: correction.humanVerdict,
      note: correction.note,
    })),
  );
/** The picks in the five-key shape the database accepts, in pick order. A
 * custom reason is the empty list; its text travels as the note. */
export const rejectionReasonsJson = (reason: CandidateReviewRejectionReasons) =>
  JSON.stringify(
    reason.kind === "custom"
      ? []
      : reason.reasons.map((pick) =>
          pick.kind === "standard"
            ? {
                kind: "standard",
                code: pick.code,
                catalogVersion: pick.catalogVersion,
                itemId: null,
                versionId: null,
              }
            : {
                kind: "brain",
                code: null,
                catalogVersion: null,
                itemId: pick.itemId,
                versionId: pick.versionId,
              },
        ),
  );
function row(value: unknown) {
  if (!Array.isArray(value) || value.length !== 1 || !rec(value[0]))
    throw new Error("Invalid candidate review result.");
  return value[0];
}
const decimal = (value: unknown) => {
  if (typeof value !== "string" || !/^(0|[1-9]\d*)$/u.test(value)) return null;
  try {
    return BigInt(value) <= BigInt("9223372036854775807") ? value : null;
  } catch {
    return null;
  }
};
export function decisionReceipt(
  value: unknown,
  command: Pick<
    CandidateReviewDecisionCommand,
    | "roleId"
    | "runId"
    | "resultId"
    | "candidacyId"
    | "profileSnapshotId"
    | "strategyVersionId"
    | "actorMemberId"
  >,
): CandidateApprovalReceipt | null {
  if (!rec(value)) return null;
  const fields = [
    "roleId",
    "runId",
    "resultId",
    "candidacyId",
    "profileSnapshotId",
    "strategyVersionId",
    "reviewActionId",
    "stateEventId",
    "auditEventId",
    "actorMemberId",
  ] as const;
  if (fields.some((field) => id(value[field]) === null)) return null;
  for (const field of [
    "roleId",
    "runId",
    "resultId",
    "candidacyId",
    "profileSnapshotId",
    "strategyVersionId",
    "actorMemberId",
  ] as const)
    if (String(value[field]).toLowerCase() !== command[field].toLowerCase())
      return null;
  if (id(value.feedbackEventId) === null) return null;
  // A receipt stored before corrections existed has no count; it replays as
  // none.
  const correctionCount =
    value.criterionCorrectionCount === undefined
      ? 0
      : value.criterionCorrectionCount;
  if (
    typeof correctionCount !== "number" ||
    !Number.isSafeInteger(correctionCount) ||
    correctionCount < 0 ||
    correctionCount > correctionsMaximum
  )
    return null;
  if (typeof value.occurredAt !== "string") return null;
  const occurredAt = new Date(value.occurredAt);
  if (
    Number.isNaN(occurredAt.getTime()) ||
    decimal(value.resultingLockVersion) === null
  )
    return null;
  return Object.freeze({
    roleId: value.roleId as string,
    runId: value.runId as string,
    resultId: value.resultId as string,
    candidacyId: value.candidacyId as string,
    profileSnapshotId: value.profileSnapshotId as string,
    strategyVersionId: value.strategyVersionId as string,
    reviewActionId: value.reviewActionId as string,
    stateEventId: value.stateEventId as string,
    auditEventId: value.auditEventId as string,
    actorMemberId: value.actorMemberId as string,
    occurredAt,
    resultingLockVersion: value.resultingLockVersion as string,
    feedbackEventId: value.feedbackEventId as string,
    criterionCorrectionCount: correctionCount,
  });
}
const decisionRefusals = new Set([
  "invalid_request",
  "actor_forbidden",
  "not_found",
  "idempotency_conflict",
  "role_inactive",
  "role_brain_not_approved",
  "run_not_finished",
  // S5a (PRO-303): approve/reject_reviewed_candidate refuse this once
  // the run has a completed child in its lineage.
  "run_superseded",
  "evidence_conflict",
  "state_conflict",
  "ineligible",
  "suppressed",
  // PRO-346: approve_reviewed_candidate refuses a missing or invalid reason
  // as reject_reviewed_candidate always has.
  "reason_required",
  "reason_invalid",
  "reason_too_long",
]);

export function createCandidateReviewRepository(
  execute: CandidateReviewQueryExecutor,
  createError: () => Error = () =>
    new Error("Candidate review database unavailable."),
): CandidateReviewPort {
  return Object.freeze({
    async approveReviewedCandidate(command: ApproveReviewedCandidateCommand) {
      try {
        const validatedReason = validateCandidateReviewApprovalReason({
          codes: command.reason.codes,
          catalogVersion: command.reason.catalogVersion,
          note: command.reason.note,
        });
        if (
          !valid(command) ||
          [
            command.candidacyId,
            command.profileSnapshotId,
            command.strategyVersionId,
            command.idempotencyKey,
            command.correlationId,
          ].some((v) => id(v) === null) ||
          decimal(command.expectedLockVersion) === null ||
          (command.expectedReviewDisposition !== "pending" &&
            command.expectedReviewDisposition !== "skipped") ||
          !contextValid(command.context) ||
          !correctionsValid(command.criterionCorrections) ||
          !validatedReason.ok
        )
          return Object.freeze({ outcome: "invalid_request" as const });
        const reason = validatedReason.value;
        const rows =
          await execute`select outcome,receipt_json as "receiptJson" from private.approve_reviewed_candidate(${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,${command.roleId}::uuid,${command.runId}::uuid,${command.resultId}::uuid,${command.candidacyId}::uuid,${command.profileSnapshotId}::uuid,${command.strategyVersionId}::uuid,${command.expectedLockVersion}::bigint,${command.expectedReviewDisposition}::text,${command.idempotencyKey}::uuid,${command.correlationId}::uuid,${JSON.stringify(command.context)}::jsonb,${reason.codes}::text[],${reason.catalogVersion}::integer,${reason.note}::text,${correctionsJson(command)}::jsonb)`;
        const r = row(rows);
        if (r.outcome === "approved" || r.outcome === "replayed") {
          const receipt = decisionReceipt(r.receiptJson, command);
          if (receipt === null) throw new Error();
          return Object.freeze({ outcome: r.outcome, receipt });
        }
        if (
          typeof r.outcome !== "string" ||
          !decisionRefusals.has(r.outcome) ||
          r.receiptJson !== null
        )
          throw new Error();
        return Object.freeze({ outcome: r.outcome }) as ReturnType<
          CandidateReviewPort["approveReviewedCandidate"]
        > extends Promise<infer T>
          ? T
          : never;
      } catch {
        throw createError();
      }
    },
    async rejectReviewedCandidate(command: RejectReviewedCandidateCommand) {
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
          !valid(command) ||
          [
            command.candidacyId,
            command.profileSnapshotId,
            command.strategyVersionId,
            command.idempotencyKey,
            command.correlationId,
          ].some((v) => id(v) === null) ||
          decimal(command.expectedLockVersion) === null ||
          (command.expectedReviewDisposition !== "pending" &&
            command.expectedReviewDisposition !== "skipped") ||
          !contextValid(command.context) ||
          !correctionsValid(command.criterionCorrections) ||
          !validatedReason.ok ||
          validatedReason.value.kind !== command.reason.kind
        )
          return Object.freeze({ outcome: "invalid_request" as const });
        const reason = validatedReason.value;
        const rows =
          await execute`select outcome,receipt_json as "receiptJson" from private.reject_reviewed_candidate(${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,${command.roleId}::uuid,${command.runId}::uuid,${command.resultId}::uuid,${command.candidacyId}::uuid,${command.profileSnapshotId}::uuid,${command.strategyVersionId}::uuid,${command.expectedLockVersion}::bigint,${command.expectedReviewDisposition}::text,${command.idempotencyKey}::uuid,${command.correlationId}::uuid,${rejectionReasonsJson(reason)}::jsonb,${reason.kind === "custom" ? reason.text : reason.note}::text,${JSON.stringify(command.context)}::jsonb,${correctionsJson(command)}::jsonb)`;
        const r = row(rows);
        if (r.outcome === "rejected" || r.outcome === "replayed") {
          const receipt: CandidateRejectionReceipt | null = decisionReceipt(
            r.receiptJson,
            command,
          );
          if (receipt === null) throw new Error();
          return Object.freeze({ outcome: r.outcome, receipt });
        }
        const refusals = new Set([...decisionRefusals, "reason_stale"]);
        if (
          typeof r.outcome !== "string" ||
          !refusals.has(r.outcome) ||
          r.receiptJson !== null
        )
          throw new Error();
        return Object.freeze({ outcome: r.outcome }) as Awaited<
          ReturnType<CandidateReviewPort["rejectReviewedCandidate"]>
        >;
      } catch {
        throw createError();
      }
    },
    async loadUnfinishedCandidateReviewRuns(
      command: LoadUnfinishedCandidateReviewRunsCommand,
    ) {
      try {
        if (
          [command.actorMemberId, command.actorAuthUserId, command.roleId].some(
            (value) => id(value) === null,
          ) ||
          (command.beforeRunNumber !== null &&
            (!Number.isSafeInteger(command.beforeRunNumber) ||
              command.beforeRunNumber < 1)) ||
          !Number.isSafeInteger(command.limit) ||
          command.limit < 1 ||
          command.limit > 25
        )
          return Object.freeze({ outcome: "invalid_request" as const });
        const rows =
          await execute`select outcome,row_json as "rowJson",has_more as "hasMore" from private.load_unfinished_candidate_review_runs(${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,${command.roleId}::uuid,${command.beforeRunNumber}::bigint,${command.limit}::integer)`;
        if (!Array.isArray(rows) || rows.length === 0 || !rec(rows[0]))
          throw new Error();
        const first = rows[0];
        if (first.outcome !== "loaded") {
          if (
            rows.length !== 1 ||
            first.rowJson !== null ||
            first.hasMore !== null ||
            (first.outcome !== "actor_forbidden" &&
              first.outcome !== "role_not_found" &&
              first.outcome !== "invalid_request")
          )
            throw new Error();
          return Object.freeze({ outcome: first.outcome });
        }
        if (typeof first.hasMore !== "boolean") throw new Error();
        const runs: CandidateReviewRunSummary[] = [];
        for (const raw of rows) {
          if (
            !rec(raw) ||
            raw.outcome !== "loaded" ||
            raw.hasMore !== first.hasMore
          )
            throw new Error();
          if (raw.rowJson === null) continue;
          if (!rec(raw.rowJson)) throw new Error();
          const value = raw.rowJson;
          const completedAt = new Date(String(value.completedAt));
          const counts = [
            value.runNumber,
            value.storedCount,
            value.pendingCount,
            value.skippedCount,
            value.approvedCount,
            value.rejectedCount,
            value.unavailableCount,
            value.threadNumber,
          ];
          if (
            id(value.runId) === null ||
            id(value.strategyId) === null ||
            (value.threadTitle !== null &&
              (typeof value.threadTitle !== "string" ||
                value.threadTitle.length === 0 ||
                value.threadTitle.length > 80)) ||
            id(value.entryResultId) === null ||
            (value.entryPass !== "pending" && value.entryPass !== "skipped") ||
            Number.isNaN(completedAt.getTime()) ||
            counts.some(
              (value) => !Number.isSafeInteger(value) || (value as number) < 0,
            )
          )
            throw new Error();
          runs.push(
            Object.freeze({
              runId: value.runId as string,
              runNumber: value.runNumber as number,
              completedAt,
              storedCount: value.storedCount as number,
              pendingCount: value.pendingCount as number,
              skippedCount: value.skippedCount as number,
              approvedCount: value.approvedCount as number,
              rejectedCount: value.rejectedCount as number,
              unavailableCount: value.unavailableCount as number,
              entryPass: value.entryPass,
              entryResultId: value.entryResultId as string,
              strategyId: value.strategyId as string,
              threadTitle: value.threadTitle as string | null,
              threadNumber: value.threadNumber as number,
              source: "crust_search" as const,
            }),
          );
        }
        // Each run's source comes from its own read, so the unfinished-runs
        // door keeps the shape an older web build decodes.
        const sources =
          runs.length === 0
            ? new Map()
            : await readSourcingRunSources(execute, {
                actorAuthUserId: command.actorAuthUserId,
                actorMemberId: command.actorMemberId,
                roleId: command.roleId,
                runIds: runs.map((run) => run.runId),
              });
        return Object.freeze({
          outcome: "loaded" as const,
          runs: Object.freeze(
            runs.map((run) =>
              Object.freeze({
                ...run,
                source:
                  sources.get(run.runId.toLowerCase())?.source ?? run.source,
              }),
            ),
          ),
          hasMore: first.hasMore,
        });
      } catch {
        throw createError();
      }
    },
  });
}
