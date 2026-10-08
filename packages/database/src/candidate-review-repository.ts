import {
  decodeCandidateReviewProfile,
  decodeCandidateReviewSignalScores,
} from "@provena/application";
import {
  candidatePipelineStates,
  candidateReviewReasonCatalogVersion,
  candidateReviewStandardReasonCodes,
  validateCandidateReviewRejectionReason,
} from "@provena/domain";
import type {
  CandidateReviewCommand,
  CandidateReviewCriterion,
  CandidateReviewDetail,
  CandidateReviewDetailOutcome,
  CandidateReviewPort,
  CandidateReviewQueue,
  ApproveReviewedCandidateCommand,
  CandidateApprovalReceipt,
  RejectReviewedCandidateCommand,
  CandidateRejectionReceipt,
  CandidateReviewRunSummary,
  CandidateSkipReceipt,
  LoadUnfinishedCandidateReviewRunsCommand,
  SkipReviewedCandidateCommand,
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
    ((!detail && command.resultId === null) || id(command.resultId)) &&
    (command.pass === undefined ||
      command.pass === "pending" ||
      command.pass === "skipped") &&
    (command.afterResultId === undefined ||
      command.afterResultId === null ||
      id(command.afterResultId)) &&
    ((command.pass ?? "pending") === "skipped" || command.afterResultId == null)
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
    value.afterResultId,
    value.recoveryAfterResultId,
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
    value.readyCount,
  ];
  if (
    ids.some((v) => v === null) ||
    nullable.some(
      (v, i) =>
        v === null &&
        [
          value.afterResultId,
          value.recoveryAfterResultId,
          value.selectedResultId,
          value.previousResultId,
          value.nextResultId,
        ][i] !== null,
    ) ||
    counts.some((v) => !Number.isSafeInteger(v) || (v as number) < 0) ||
    typeof value.runStatus !== "string" ||
    !runStatuses.has(value.runStatus) ||
    (value.pass !== "pending" && value.pass !== "skipped") ||
    typeof value.selectedReviewable !== "boolean" ||
    (value.selectedPosition !== null &&
      (!Number.isSafeInteger(value.selectedPosition) ||
        (value.selectedPosition as number) < 1))
  )
    return null;
  return Object.freeze({
    afterResultId: value.afterResultId as string | null,
    recoveryAfterResultId: value.recoveryAfterResultId as string | null,
    approvedCount: value.approvedCount as number,
    nextResultId: value.nextResultId as string | null,
    pendingCount: value.pendingCount as number,
    pass: value.pass,
    previousResultId: value.previousResultId as string | null,
    rejectedCount: value.rejectedCount as number,
    readyCount: value.readyCount as number,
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
  "pass_exhausted",
  "run_not_finished",
]);
const queueRefusals = new Set([
  "actor_forbidden",
  "role_not_found",
  "run_not_found",
  "result_not_found",
  "cursor_not_found",
  "invalid_request",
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
    Array.from(value).length > 0 &&
    Array.from(value).length <= maximum
    ? value
    : null;
}
const decimal = (value: unknown) => {
  if (typeof value !== "string" || !/^(0|[1-9]\d*)$/u.test(value)) return null;
  try {
    return BigInt(value) <= BigInt("9223372036854775807") ? value : null;
  } catch {
    return null;
  }
};
function approvalReceipt(
  value: unknown,
  command: ApproveReviewedCandidateCommand,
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
  });
}
function rejectionReceipt(
  value: unknown,
  command: RejectReviewedCandidateCommand,
): CandidateRejectionReceipt | null {
  const base = approvalReceipt(value, command);
  if (base === null || !rec(value) || id(value.feedbackEventId) === null)
    return null;
  return Object.freeze({
    ...base,
    feedbackEventId: value.feedbackEventId as string,
  });
}
function skipReceipt(
  value: unknown,
  command: SkipReviewedCandidateCommand,
): CandidateSkipReceipt | null {
  if (!rec(value)) return null;
  const fields = [
    "roleId",
    "runId",
    "resultId",
    "candidacyId",
    "profileSnapshotId",
    "strategyVersionId",
    "reviewActionId",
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
  if (typeof value.occurredAt !== "string") return null;
  const occurredAt = new Date(value.occurredAt);
  if (
    Number.isNaN(occurredAt.getTime()) ||
    decimal(value.resultingLockVersion) === null ||
    value.stateEventId !== undefined ||
    value.feedbackEventId !== undefined ||
    value.resultingLockVersion !== command.expectedLockVersion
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
    auditEventId: value.auditEventId as string,
    actorMemberId: value.actorMemberId as string,
    occurredAt,
    resultingLockVersion: value.resultingLockVersion as string,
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
  // S5a (PRO-303): approve/reject/skip_reviewed_candidate refuse this once
  // the run has a completed child in its lineage.
  "run_superseded",
  "evidence_conflict",
  "state_conflict",
  "ineligible",
  "suppressed",
]);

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
          await execute`select outcome,queue_json as "queueJson" from private.load_candidate_review_queue(${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,${command.roleId}::uuid,${command.runId}::uuid,${command.resultId}::uuid,${command.pass ?? "pending"}::text,${command.afterResultId ?? null}::uuid)`;
        const r = row(rows);
        if (typeof r.outcome !== "string") throw new Error();
        if (r.queueJson === null) {
          if (!queueRefusals.has(r.outcome)) throw new Error();
          return Object.freeze({
            outcome: r.outcome as
              | "actor_forbidden"
              | "role_not_found"
              | "run_not_found"
              | "result_not_found"
              | "cursor_not_found"
              | "invalid_request",
          });
        }
        if (!queueOutcomes.has(r.outcome)) throw new Error();
        const q = queue(r.queueJson);
        if (
          q === null ||
          q.runId.toLowerCase() !== command.runId.toLowerCase() ||
          q.pass !== (command.pass ?? "pending") ||
          q.afterResultId?.toLowerCase() !==
            (command.afterResultId ?? null)?.toLowerCase() ||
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
            | "pass_exhausted"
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
        const availabilityReasons = new Set([
          "already_decided",
          "role_inactive",
          "role_brain_not_approved",
          "ineligible",
          "candidate_changed",
          "suppressed",
        ]);
        const candidacyId = d.candidacyId === null ? null : id(d.candidacyId);
        const lock =
          d.candidacyLockVersion === null
            ? null
            : decimal(d.candidacyLockVersion);
        if (
          (d.candidacyId !== null && candidacyId === null) ||
          (d.pipelineState !== null &&
            (typeof d.pipelineState !== "string" ||
              !new Set<string>(candidatePipelineStates).has(
                d.pipelineState,
              ))) ||
          (d.candidacyLockVersion !== null && lock === null) ||
          typeof d.reviewDisposition !== "string" ||
          !new Set([
            "pending",
            "approved",
            "rejected",
            "skipped",
            "not_reviewable",
          ]).has(d.reviewDisposition) ||
          !rec(d.approvalAvailability) ||
          typeof d.approvalAvailability.available !== "boolean" ||
          (d.approvalAvailability.available
            ? d.approvalAvailability.reason !== null ||
              candidacyId === null ||
              lock === null
            : typeof d.approvalAvailability.reason !== "string" ||
              !availabilityReasons.has(d.approvalAvailability.reason))
        )
          throw new Error();
        let decision: CandidateReviewDetail["decision"] = null;
        if (d.decision !== null) {
          if (
            !rec(d.decision) ||
            id(d.decision.id) === null ||
            id(d.decision.actorMemberId) === null ||
            (d.decision.action !== "approve" && d.decision.action !== "reject")
          )
            throw new Error();
          if (typeof d.decision.occurredAt !== "string") throw new Error();
          const decisionAt = new Date(d.decision.occurredAt);
          if (Number.isNaN(decisionAt.getTime())) throw new Error();
          let feedback: NonNullable<
            CandidateReviewDetail["decision"]
          >["feedback"] = null;
          if (d.decision.feedback !== null) {
            const raw = d.decision.feedback;
            if (
              !rec(raw) ||
              id(raw.id) === null ||
              !new Set(["standard", "brain", "custom"]).has(
                String(raw.sourceKind),
              ) ||
              (raw.sourceCode !== null &&
                string(raw.sourceCode, 300) === null) ||
              (raw.sourceCatalogVersion !== null &&
                (typeof raw.sourceCatalogVersion !== "number" ||
                  !Number.isInteger(raw.sourceCatalogVersion) ||
                  raw.sourceCatalogVersion < 1)) ||
              (raw.sourceItemId !== null && id(raw.sourceItemId) === null) ||
              (raw.sourceVersionId !== null &&
                id(raw.sourceVersionId) === null) ||
              (raw.sourceStableKey !== null &&
                string(raw.sourceStableKey, 300) === null) ||
              string(raw.sourceText, 4_000) === null ||
              (raw.note !== null && string(raw.note, 2_000) === null)
            )
              throw new Error();
            feedback = Object.freeze({
              id: raw.id as string,
              sourceKind: raw.sourceKind as "standard" | "brain" | "custom",
              sourceCode: raw.sourceCode as string | null,
              sourceCatalogVersion: raw.sourceCatalogVersion as number | null,
              sourceItemId: raw.sourceItemId as string | null,
              sourceVersionId: raw.sourceVersionId as string | null,
              sourceStableKey: raw.sourceStableKey as string | null,
              sourceText: raw.sourceText as string,
              note: raw.note as string | null,
            });
          }
          if (d.decision.action === "reject" && feedback === null)
            throw new Error();
          if (d.decision.action === "approve" && feedback !== null)
            throw new Error();
          decision = Object.freeze({
            id: d.decision.id as string,
            action: d.decision.action,
            actorMemberId: d.decision.actorMemberId as string,
            occurredAt: decisionAt,
            feedback,
          });
        }
        let latestSkip: CandidateReviewDetail["latestSkip"] = null;
        if (d.latestSkip !== null) {
          if (
            !rec(d.latestSkip) ||
            id(d.latestSkip.id) === null ||
            id(d.latestSkip.actorMemberId) === null ||
            typeof d.latestSkip.occurredAt !== "string"
          )
            throw new Error();
          const occurredAt = new Date(d.latestSkip.occurredAt);
          if (Number.isNaN(occurredAt.getTime())) throw new Error();
          latestSkip = Object.freeze({
            id: d.latestSkip.id as string,
            actorMemberId: d.latestSkip.actorMemberId as string,
            occurredAt,
          });
        }
        if (
          !rec(d.rejectionReasons) ||
          !Array.isArray(d.rejectionReasons.standards)
        )
          throw new Error();
        const standards = d.rejectionReasons.standards;
        if (
          standards.length !== candidateReviewStandardReasonCodes.length ||
          d.rejectionReasons.standardCatalogVersion !==
            candidateReviewReasonCatalogVersion ||
          standards.some(
            (code, index) => code !== candidateReviewStandardReasonCodes[index],
          )
        )
          throw new Error();
        const brainVersionId =
          d.rejectionReasons.brainVersionId === null
            ? null
            : id(d.rejectionReasons.brainVersionId);
        if (
          (d.rejectionReasons.brainVersionId !== null &&
            brainVersionId === null) ||
          !Array.isArray(d.rejectionReasons.brain) ||
          d.rejectionReasons.brain.length > 100
        )
          throw new Error();
        const brain = d.rejectionReasons.brain.map((option: unknown) => {
          if (
            !rec(option) ||
            id(option.itemId) === null ||
            string(option.stableKey, 300) === null ||
            string(option.text, 4_000) === null
          )
            throw new Error();
          return Object.freeze({
            itemId: option.itemId as string,
            stableKey: option.stableKey as string,
            text: option.text as string,
          });
        });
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
            !["judgement", "deterministic", "not_ranked", "checklist"].includes(
              String(d.evaluation.evaluationKind),
            ) ||
            (d.evaluation.evaluationKind === "not_ranked"
              ? d.evaluation.score !== null || d.evaluation.tier !== null
              : ((d.evaluation.evaluationKind !== "checklist" ||
                  d.evaluation.score !== null) &&
                  (num(d.evaluation.score) === null ||
                    num(d.evaluation.score)! < 0 ||
                    num(d.evaluation.score)! > 100)) ||
                !Number.isSafeInteger(d.evaluation.tier) ||
                (d.evaluation.tier as number) < 1 ||
                (d.evaluation.tier as number) >
                  (d.evaluation.evaluationKind === "checklist" ? 2 : 3)) ||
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
            evaluationKind: d.evaluation.evaluationKind as
              "judgement" | "deterministic" | "not_ranked" | "checklist",
            score:
              d.evaluation.score === null ? null : num(d.evaluation.score)!,
            tier: d.evaluation.tier as number | null,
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
            candidacyId,
            pipelineState: d.pipelineState as string | null,
            candidacyLockVersion: lock,
            reviewDisposition: d.reviewDisposition as string,
            approvalAvailability: Object.freeze({
              available: d.approvalAvailability.available,
              reason: d.approvalAvailability.reason,
            }) as CandidateReviewDetail["approvalAvailability"],
            rejectionReasons: Object.freeze({
              standardCatalogVersion: candidateReviewReasonCatalogVersion,
              standards: Object.freeze([...candidateReviewStandardReasonCodes]),
              brainVersionId,
              brain: Object.freeze(brain),
            }),
            decision,
            latestSkip,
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
    async approveReviewedCandidate(command: ApproveReviewedCandidateCommand) {
      try {
        if (
          !valid(command, true) ||
          [
            command.candidacyId,
            command.profileSnapshotId,
            command.strategyVersionId,
            command.idempotencyKey,
            command.correlationId,
          ].some((v) => id(v) === null) ||
          decimal(command.expectedLockVersion) === null ||
          (command.expectedReviewDisposition !== "pending" &&
            command.expectedReviewDisposition !== "skipped")
        )
          return Object.freeze({ outcome: "invalid_request" as const });
        const rows =
          await execute`select outcome,receipt_json as "receiptJson" from private.approve_reviewed_candidate(${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,${command.roleId}::uuid,${command.runId}::uuid,${command.resultId}::uuid,${command.candidacyId}::uuid,${command.profileSnapshotId}::uuid,${command.strategyVersionId}::uuid,${command.expectedLockVersion}::bigint,${command.expectedReviewDisposition}::text,${command.idempotencyKey}::uuid,${command.correlationId}::uuid)`;
        const r = row(rows);
        if (r.outcome === "approved" || r.outcome === "replayed") {
          const receipt = approvalReceipt(r.receiptJson, command);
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
        const validatedReason = validateCandidateReviewRejectionReason(
          command.reason,
        );
        if (
          !valid(command, true) ||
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
          !validatedReason.ok
        )
          return Object.freeze({ outcome: "invalid_request" as const });
        const reason = validatedReason.value;
        const rows =
          await execute`select outcome,receipt_json as "receiptJson" from private.reject_reviewed_candidate(${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,${command.roleId}::uuid,${command.runId}::uuid,${command.resultId}::uuid,${command.candidacyId}::uuid,${command.profileSnapshotId}::uuid,${command.strategyVersionId}::uuid,${command.expectedLockVersion}::bigint,${command.expectedReviewDisposition}::text,${command.idempotencyKey}::uuid,${command.correlationId}::uuid,${reason.kind}::text,${reason.kind === "standard" ? reason.code : null}::text,${reason.kind === "standard" ? reason.catalogVersion : null}::integer,${reason.kind === "brain" ? reason.itemId : null}::uuid,${reason.kind === "brain" ? reason.versionId : null}::uuid,${reason.kind === "custom" ? reason.text : reason.note}::text)`;
        const r = row(rows);
        if (r.outcome === "rejected" || r.outcome === "replayed") {
          const receipt = rejectionReceipt(r.receiptJson, command);
          if (receipt === null) throw new Error();
          return Object.freeze({ outcome: r.outcome, receipt });
        }
        const refusals = new Set([
          ...decisionRefusals,
          "reason_required",
          "reason_invalid",
          "reason_too_long",
          "reason_stale",
        ]);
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
    async skipReviewedCandidate(command: SkipReviewedCandidateCommand) {
      try {
        if (
          !valid(command, true) ||
          [
            command.candidacyId,
            command.profileSnapshotId,
            command.strategyVersionId,
            command.idempotencyKey,
            command.correlationId,
          ].some((v) => id(v) === null) ||
          decimal(command.expectedLockVersion) === null ||
          (command.expectedReviewDisposition !== "pending" &&
            command.expectedReviewDisposition !== "skipped")
        )
          return Object.freeze({ outcome: "invalid_request" as const });
        const rows =
          await execute`select outcome,receipt_json as "receiptJson" from private.skip_reviewed_candidate(${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,${command.roleId}::uuid,${command.runId}::uuid,${command.resultId}::uuid,${command.candidacyId}::uuid,${command.profileSnapshotId}::uuid,${command.strategyVersionId}::uuid,${command.expectedLockVersion}::bigint,${command.expectedReviewDisposition}::text,${command.idempotencyKey}::uuid,${command.correlationId}::uuid)`;
        const r = row(rows);
        if (r.outcome === "skipped" || r.outcome === "replayed") {
          const receipt = skipReceipt(r.receiptJson, command);
          if (receipt === null) throw new Error();
          return Object.freeze({ outcome: r.outcome, receipt });
        }
        if (
          typeof r.outcome !== "string" ||
          !decisionRefusals.has(r.outcome) ||
          r.receiptJson !== null
        )
          throw new Error();
        return Object.freeze({ outcome: r.outcome }) as Awaited<
          ReturnType<CandidateReviewPort["skipReviewedCandidate"]>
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
            }),
          );
        }
        return Object.freeze({
          outcome: "loaded" as const,
          runs: Object.freeze(runs),
          hasMore: first.hasMore,
        });
      } catch {
        throw createError();
      }
    },
  });
}
