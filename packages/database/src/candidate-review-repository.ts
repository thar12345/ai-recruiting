import {
  decodeCandidateReviewProfile,
  decodeCandidateReviewSignalScores,
} from "@provena/application";
import type {
  CandidateReviewCommand,
  CandidateReviewCriterion,
  CandidateReviewDetail,
  CandidateReviewDetailOutcome,
  CandidateReviewPort,
  CandidateReviewQueue,
} from "@provena/application";

export type CandidateReviewQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const rec = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const id = (v: unknown) => (typeof v === "string" && uuid.test(v) ? v : null);
const num = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v)
    ? v
    : typeof v === "string" && v !== "" && Number.isFinite(Number(v))
      ? Number(v)
      : null;
function valid(command: CandidateReviewCommand, detail = false) {
  return (
    id(command.actorMemberId) &&
    id(command.actorAuthUserId) &&
    id(command.roleId) &&
    id(command.runId) &&
    ((!detail && command.resultId === null) || id(command.resultId))
  );
}
function row(value: unknown) {
  if (!Array.isArray(value) || value.length !== 1 || !rec(value[0]))
    throw new Error("Invalid candidate review result.");
  return value[0];
}
function queue(value: unknown): CandidateReviewQueue | null {
  if (!rec(value)) return null;
  const ids = [value.runId, value.strategyVersionId].map(id);
  const nullable = [
    value.selectedResultId,
    value.previousResultId,
    value.nextResultId,
  ].map((v) => (v === null ? null : id(v)));
  const counts = [
    value.runNumber,
    value.storedCount,
    value.pendingCount,
    value.approvedCount,
    value.rejectedCount,
    value.skippedCount,
    value.unavailableCount,
  ];
  if (
    ids.some((v) => v === null) ||
    nullable.some(
      (v, i) =>
        v === null &&
        [value.selectedResultId, value.previousResultId, value.nextResultId][
          i
        ] !== null,
    ) ||
    counts.some((v) => !Number.isSafeInteger(v) || (v as number) < 0) ||
    typeof value.runStatus !== "string" ||
    !runStatuses.has(value.runStatus) ||
    typeof value.selectedReviewable !== "boolean" ||
    (value.selectedPosition !== null &&
      (!Number.isSafeInteger(value.selectedPosition) ||
        (value.selectedPosition as number) < 1))
  )
    return null;
  return Object.freeze({
    approvedCount: value.approvedCount as number,
    nextResultId: value.nextResultId as string | null,
    pendingCount: value.pendingCount as number,
    previousResultId: value.previousResultId as string | null,
    rejectedCount: value.rejectedCount as number,
    runId: value.runId as string,
    runNumber: value.runNumber as number,
    runStatus: value.runStatus,
    selectedPosition: value.selectedPosition as number | null,
    selectedResultId: value.selectedResultId as string | null,
    selectedReviewable: value.selectedReviewable,
    skippedCount: value.skippedCount as number,
    storedCount: value.storedCount as number,
    strategyVersionId: value.strategyVersionId as string,
    unavailableCount: value.unavailableCount as number,
  });
}

const queueOutcomes = new Set([
  "loaded",
  "empty_run",
  "no_reviewable_candidates",
  "no_pending_candidates",
  "selected_not_reviewable",
  "run_not_finished",
]);
const queueRefusals = new Set([
  "actor_forbidden",
  "role_not_found",
  "run_not_found",
  "result_not_found",
]);
const detailRefusals = new Set([
  "actor_forbidden",
  "role_not_found",
  "not_found",
  "inconsistent_evidence",
]);
const criterionOutcomes = new Set(["matched", "partial", "missed", "unknown"]);
const runStatuses = new Set([
  "queued",
  "running",
  "evaluating",
  "partially_completed",
  "completed",
  "failed",
  "cancelled",
]);
function string(value: unknown, maximum: number): string | null {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= maximum
    ? value
    : null;
}

export function createCandidateReviewRepository(
  execute: CandidateReviewQueryExecutor,
  createError: () => Error = () =>
    new Error("Candidate review database unavailable."),
): CandidateReviewPort {
  return Object.freeze({
    async loadCandidateReviewQueue(command: CandidateReviewCommand) {
      try {
        if (!valid(command))
          return Object.freeze({ outcome: "run_not_found" as const });
        const rows =
          await execute`select outcome,queue_json as "queueJson" from private.load_candidate_review_queue(${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,${command.roleId}::uuid,${command.runId}::uuid,${command.resultId}::uuid)`;
        const r = row(rows);
        if (typeof r.outcome !== "string") throw new Error();
        if (r.queueJson === null) {
          if (!queueRefusals.has(r.outcome)) throw new Error();
          return Object.freeze({
            outcome: r.outcome as
              | "actor_forbidden"
              | "role_not_found"
              | "run_not_found"
              | "result_not_found",
          });
        }
        if (!queueOutcomes.has(r.outcome)) throw new Error();
        const q = queue(r.queueJson);
        if (
          q === null ||
          q.runId.toLowerCase() !== command.runId.toLowerCase() ||
          (r.outcome !== "run_not_finished" &&
            command.resultId !== null &&
            q.selectedResultId?.toLowerCase() !==
              command.resultId.toLowerCase())
        )
          throw new Error();
        return Object.freeze({
          outcome: r.outcome as
            | "loaded"
            | "empty_run"
            | "no_reviewable_candidates"
            | "no_pending_candidates"
            | "selected_not_reviewable"
            | "run_not_finished",
          queue: q,
        });
      } catch {
        throw createError();
      }
    },
    async loadCandidateReviewDetail(
      command: CandidateReviewCommand & Readonly<{ resultId: string }>,
    ) {
      try {
        if (!valid(command, true))
          return Object.freeze({ outcome: "not_found" as const });
        const rows =
          await execute`select outcome,detail_json as "detailJson" from private.load_candidate_review_detail(${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,${command.roleId}::uuid,${command.runId}::uuid,${command.resultId}::uuid)`;
        const r = row(rows);
        if (r.outcome !== "loaded") {
          if (
            typeof r.outcome !== "string" ||
            !detailRefusals.has(r.outcome) ||
            r.detailJson !== null
          )
            throw new Error();
          return Object.freeze({
            outcome: r.outcome as Exclude<
              CandidateReviewDetailOutcome["outcome"],
              "loaded"
            >,
          });
        }
        if (!rec(r.detailJson)) throw new Error();
        const d = r.detailJson;
        const schema = num(d.profileSchemaVersion);
        const profile =
          schema === null
            ? null
            : decodeCandidateReviewProfile(schema, d.profile);
        const observed =
          d.observedAt instanceof Date
            ? d.observedAt
            : new Date(String(d.observedAt));
        if (profile === null)
          return Object.freeze({ outcome: "unsupported_profile" as const });
        const signalScores = decodeCandidateReviewSignalScores(d.signalScores);
        if (
          [d.resultId, d.runId, d.strategyVersionId, d.profileSnapshotId].some(
            (v) => id(v) === null,
          ) ||
          !Number.isSafeInteger(d.runNumber) ||
          !Number.isSafeInteger(d.strategyVersionNumber) ||
          Number.isNaN(observed.getTime())
        )
          throw new Error();
        if (
          id(d.resultId)?.toLowerCase() !== command.resultId.toLowerCase() ||
          id(d.runId)?.toLowerCase() !== command.runId.toLowerCase() ||
          signalScores === null ||
          (d.matchScore !== null &&
            (num(d.matchScore) === null ||
              num(d.matchScore)! < 0 ||
              num(d.matchScore)! > 100))
        )
          throw new Error();
        let evaluation: CandidateReviewDetail["evaluation"] = null;
        if (d.evaluation !== null) {
          if (
            !rec(d.evaluation) ||
            id(d.evaluation.id) === null ||
            num(d.evaluation.score) === null ||
            num(d.evaluation.score)! < 0 ||
            num(d.evaluation.score)! > 100 ||
            !Number.isSafeInteger(d.evaluation.tier) ||
            (d.evaluation.tier as number) < 1 ||
            (d.evaluation.tier as number) > 3 ||
            string(d.evaluation.rankingReason, 4000) === null ||
            !Array.isArray(d.evaluation.criteria) ||
            d.evaluation.criteria.length > 50
          )
            throw new Error();
          const decodedCriteria: CandidateReviewCriterion[] = [];
          for (const rawCriterion of d.evaluation.criteria) {
            if (!rec(rawCriterion)) throw new Error();
            const contribution = num(rawCriterion.scoreContribution);
            const criterionId = id(rawCriterion.criterionId);
            const label = string(rawCriterion.label, 500);
            const explanation = string(rawCriterion.explanation, 4000);
            if (
              criterionId === null ||
              label === null ||
              explanation === null ||
              typeof rawCriterion.outcome !== "string" ||
              !criterionOutcomes.has(rawCriterion.outcome) ||
              contribution === null ||
              contribution < -100 ||
              contribution > 100
            )
              throw new Error();
            decodedCriteria.push(
              Object.freeze({
                criterionId,
                label,
                outcome: rawCriterion.outcome,
                scoreContribution: contribution,
                explanation,
                evidence: rawCriterion.evidence,
              }),
            );
          }
          evaluation = Object.freeze({
            id: d.evaluation.id as string,
            score: num(d.evaluation.score)!,
            tier: d.evaluation.tier as number,
            rankingReason: d.evaluation.rankingReason as string,
            criteria: Object.freeze(decodedCriteria),
          });
        }
        return Object.freeze({
          outcome: "loaded" as const,
          detail: Object.freeze({
            resultId: d.resultId as string,
            runId: d.runId as string,
            runNumber: d.runNumber as number,
            strategyVersionId: d.strategyVersionId as string,
            strategyVersionNumber: d.strategyVersionNumber as number,
            profileSnapshotId: d.profileSnapshotId as string,
            profileSchemaVersion: schema!,
            observedAt: observed,
            matchScore: num(d.matchScore),
            signalScores,
            profile,
            evaluation,
          }),
        });
      } catch {
        throw createError();
      }
    },
  });
}
