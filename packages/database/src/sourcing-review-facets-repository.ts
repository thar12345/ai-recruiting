import {
  decodeCandidateReviewProfile,
  criterionVerdictCorrectionVerdicts,
  sourcingReviewCriterionOutcomes,
  sourcingReviewDispositions,
  sourcingReviewFacetsMaximumResultIds,
  sourcingReviewUnavailableReasons,
} from "@provena/application";
import type {
  SourcingReviewCriterionOutcome,
  SourcingReviewDisposition,
  SourcingReviewFacetsCommand,
  SourcingReviewFacetsCriterion,
  SourcingReviewFacetsDecision,
  SourcingReviewFacetsOutcome,
  SourcingReviewFacetsPort,
  SourcingReviewFacetsProfile,
  SourcingReviewFacetsRejectionReasons,
  SourcingReviewFacetsRow,
  SourcingReviewFacetsRun,
  SourcingReviewUnavailableReason,
} from "@provena/application";
import { candidateReviewStandardReasonCodes } from "@provena/domain";

/**
 * Adapts `private.load_sourcing_run_review_facets` to the application port.
 * Every key is checked exactly, so a database revision this adapter was not
 * written for is refused rather than half-read.
 */
export type SourcingReviewFacetsQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const lockVersionPattern = /^(0|[1-9]\d*)$/u;

const refusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "role_not_found",
  "run_not_found",
  "invalid_request",
]);
const dispositions: ReadonlySet<string> = new Set(sourcingReviewDispositions);
const unavailableReasons: ReadonlySet<string> = new Set(
  sourcingReviewUnavailableReasons,
);
const standardCodes: ReadonlySet<string> = new Set(
  candidateReviewStandardReasonCodes,
);
const criterionOutcomes: ReadonlySet<unknown> = new Set(
  sourcingReviewCriterionOutcomes,
);
const correctionVerdicts: ReadonlySet<unknown> = new Set(
  criterionVerdictCorrectionVerdicts,
);

const queryKeys = ["outcome", "rowJson", "runJson"] as const;
const runFacetKeys = [
  "approvedCount",
  "readyCount",
  "rejectedCount",
  "rejectionReasons",
  "roleActive",
  "roleBrainApproved",
  "runId",
  "runSuperseded",
  "unavailableCount",
  "undecidedCount",
] as const;
const rowFacetKeys = [
  "candidacyId",
  "candidacyLockVersion",
  "decision",
  "profileSnapshotId",
  "resultId",
  "reviewDisposition",
  "reviewable",
  "strategyVersionId",
  "unavailableReason",
] as const;
const profileFacetKeys = ["profile", "profileSchemaVersion"] as const;
const criteriaFacetKeys = ["criteria"] as const;
const criterionKeys = [
  "correction",
  "criterionEvaluationId",
  "judgeOutcome",
  "requirementId",
  "role",
  "strategyCriterionId",
] as const;
const correctionKeys = [
  "actorMemberId",
  "humanVerdict",
  "note",
  "occurredAt",
] as const;
const criteriaMaximum = 12;
const reasonKeys = [
  "brain",
  "brainVersionId",
  "standardCatalogVersion",
  "standards",
] as const;
const brainItemKeys = ["itemId", "stableKey", "text"] as const;
const decisionKeys = [
  "action",
  "actorDisplayName",
  "actorMemberId",
  "feedback",
  "occurredAt",
] as const;
const feedbackKeys = ["note", "sourceKind", "sourceText"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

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

function readUuid(value: unknown): string {
  if (typeof value !== "string" || !canonicalUuidPattern.test(value)) {
    throw new Error("Invalid review facets identifier.");
  }
  return value;
}

function readNullableUuid(value: unknown): string | null {
  return value === null ? null : readUuid(value);
}

function readCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error("Invalid review facets count.");
  }
  return value;
}

function readBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") {
    throw new Error("Invalid review facets flag.");
  }
  return value;
}

function readString(value: unknown): string {
  if (typeof value !== "string") throw new Error("Invalid review facets text.");
  return value;
}

function readNullableString(value: unknown): string | null {
  return value === null ? null : readString(value);
}

/** Timestamps inside the jsonb envelope arrive as ISO strings. */
function readJsonTimestamp(value: unknown): Date {
  if (
    typeof value !== "string" ||
    !/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/u.test(
      value,
    )
  ) {
    throw new Error("Invalid review facets timestamp.");
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error("Invalid review facets timestamp.");
  }
  return parsed;
}

function readRejectionReasons(
  value: unknown,
): SourcingReviewFacetsRejectionReasons {
  if (!isRecord(value) || !hasExactKeys(value, reasonKeys)) {
    throw new Error("Invalid review facets rejection reasons.");
  }
  const { brain, brainVersionId, standardCatalogVersion, standards } = value;
  if (
    !Array.isArray(brain) ||
    !Array.isArray(standards) ||
    typeof standardCatalogVersion !== "number" ||
    !Number.isSafeInteger(standardCatalogVersion)
  ) {
    throw new Error("Invalid review facets rejection reasons.");
  }
  return Object.freeze({
    brain: Object.freeze(
      brain.map((item) => {
        if (!isRecord(item) || !hasExactKeys(item, brainItemKeys)) {
          throw new Error("Invalid review facets Brain reason.");
        }
        return Object.freeze({
          itemId: readUuid(item.itemId),
          stableKey: readString(item.stableKey),
          text: readString(item.text),
        });
      }),
    ),
    brainVersionId: readNullableUuid(brainVersionId),
    standardCatalogVersion,
    standards: Object.freeze(
      standards.map((code) => {
        if (typeof code !== "string" || !standardCodes.has(code)) {
          throw new Error("Invalid review facets standard reason.");
        }
        return code as SourcingReviewFacetsRejectionReasons["standards"][number];
      }),
    ),
  });
}

function readRun(value: unknown, runId: string): SourcingReviewFacetsRun {
  if (!isRecord(value) || !hasExactKeys(value, runFacetKeys)) {
    throw new Error("Invalid review facets run.");
  }
  const returnedRunId = readUuid(value.runId);
  if (returnedRunId.toLowerCase() !== runId.toLowerCase()) {
    throw new Error("Review facets run does not match the request.");
  }
  return Object.freeze({
    approvedCount: readCount(value.approvedCount),
    readyCount: readCount(value.readyCount),
    rejectedCount: readCount(value.rejectedCount),
    rejectionReasons: readRejectionReasons(value.rejectionReasons),
    roleActive: readBoolean(value.roleActive),
    roleBrainApproved: readBoolean(value.roleBrainApproved),
    runId: returnedRunId,
    runSuperseded: readBoolean(value.runSuperseded),
    unavailableCount: readCount(value.unavailableCount),
    undecidedCount: readCount(value.undecidedCount),
  });
}

function readDecision(value: unknown): SourcingReviewFacetsDecision | null {
  if (value === null) return null;
  if (!isRecord(value) || !hasExactKeys(value, decisionKeys)) {
    throw new Error("Invalid review facets decision.");
  }
  if (value.action !== "approve" && value.action !== "reject") {
    throw new Error("Invalid review facets decision action.");
  }
  let feedback: SourcingReviewFacetsDecision["feedback"] = null;
  if (value.feedback !== null) {
    const stored = value.feedback;
    if (!isRecord(stored) || !hasExactKeys(stored, feedbackKeys)) {
      throw new Error("Invalid review facets feedback.");
    }
    if (
      stored.sourceKind !== "standard" &&
      stored.sourceKind !== "brain" &&
      stored.sourceKind !== "custom" &&
      stored.sourceKind !== "approval"
    ) {
      throw new Error("Invalid review facets feedback source.");
    }
    feedback = Object.freeze({
      note: readNullableString(stored.note),
      sourceKind: stored.sourceKind,
      sourceText: readString(stored.sourceText),
    });
  }
  return Object.freeze({
    action: value.action,
    actorDisplayName: readNullableString(value.actorDisplayName),
    actorMemberId: readUuid(value.actorMemberId),
    feedback,
    occurredAt: readJsonTimestamp(value.occurredAt),
  });
}

function readCriteria(
  value: unknown,
): readonly SourcingReviewFacetsCriterion[] {
  if (!Array.isArray(value) || value.length > criteriaMaximum) {
    throw new Error("Invalid review facets criteria.");
  }
  const seen = new Set<string>();
  return Object.freeze(
    value.map((item): SourcingReviewFacetsCriterion => {
      if (!isRecord(item) || !hasExactKeys(item, criterionKeys)) {
        throw new Error("Invalid review facets criterion.");
      }
      const criterionEvaluationId = readUuid(item.criterionEvaluationId);
      if (seen.has(criterionEvaluationId.toLowerCase())) {
        throw new Error("Repeated review facets criterion.");
      }
      seen.add(criterionEvaluationId.toLowerCase());
      if (item.role !== "requirement" && item.role !== "preference") {
        throw new Error("Invalid review facets criterion role.");
      }
      if (
        !criterionOutcomes.has(item.judgeOutcome) ||
        typeof item.judgeOutcome !== "string"
      ) {
        throw new Error("Invalid review facets criterion outcome.");
      }
      const requirementId = readNullableString(item.requirementId);
      if ((item.role === "requirement") !== (requirementId !== null)) {
        throw new Error("Review facets criterion role disagrees with its id.");
      }
      let correction: SourcingReviewFacetsCriterion["correction"] = null;
      if (item.correction !== null) {
        const stored = item.correction;
        if (!isRecord(stored) || !hasExactKeys(stored, correctionKeys)) {
          throw new Error("Invalid review facets correction.");
        }
        if (
          !correctionVerdicts.has(stored.humanVerdict) ||
          typeof stored.humanVerdict !== "string"
        ) {
          throw new Error("Invalid review facets correction verdict.");
        }
        correction = Object.freeze({
          actorMemberId: readUuid(stored.actorMemberId),
          humanVerdict: stored.humanVerdict as NonNullable<
            SourcingReviewFacetsCriterion["correction"]
          >["humanVerdict"],
          note: readNullableString(stored.note),
          occurredAt: readJsonTimestamp(stored.occurredAt),
        });
      }
      return Object.freeze({
        correction,
        criterionEvaluationId,
        judgeOutcome: item.judgeOutcome as SourcingReviewCriterionOutcome,
        requirementId,
        role: item.role,
        strategyCriterionId: readUuid(item.strategyCriterionId),
      });
    }),
  );
}

function readProfile(
  value: Record<string, unknown>,
): SourcingReviewFacetsProfile {
  const schemaVersion = value.profileSchemaVersion;
  if (
    typeof schemaVersion !== "number" ||
    !Number.isSafeInteger(schemaVersion)
  ) {
    throw new Error("Invalid review facets profile schema version.");
  }
  const profile = decodeCandidateReviewProfile(schemaVersion, value.profile);
  return profile === null
    ? Object.freeze({ status: "unsupported_profile" as const })
    : Object.freeze({
        profile,
        schemaVersion,
        status: "loaded" as const,
      });
}

function readRow(
  value: unknown,
  includeProfiles: boolean,
  includeCriteria: boolean,
): SourcingReviewFacetsRow {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      ...rowFacetKeys,
      ...(includeProfiles ? profileFacetKeys : []),
      ...(includeCriteria ? criteriaFacetKeys : []),
    ])
  ) {
    throw new Error("Invalid review facets row.");
  }
  const disposition = value.reviewDisposition;
  const reason = value.unavailableReason;
  if (typeof disposition !== "string" || !dispositions.has(disposition)) {
    throw new Error("Invalid review facets disposition.");
  }
  if (
    reason !== null &&
    (typeof reason !== "string" || !unavailableReasons.has(reason))
  ) {
    throw new Error("Invalid review facets unavailable reason.");
  }
  const reviewable = readBoolean(value.reviewable);
  if (reviewable !== (reason === null)) {
    throw new Error("Review facets reviewability disagrees with its reason.");
  }
  const lockVersion = value.candidacyLockVersion;
  if (
    lockVersion !== null &&
    (typeof lockVersion !== "string" || !lockVersionPattern.test(lockVersion))
  ) {
    throw new Error("Invalid review facets lock version.");
  }
  return Object.freeze({
    candidacyId: readNullableUuid(value.candidacyId),
    candidacyLockVersion: lockVersion,
    criteria: includeCriteria ? readCriteria(value.criteria) : null,
    decision: readDecision(value.decision),
    profile: includeProfiles ? readProfile(value) : null,
    profileSnapshotId: readUuid(value.profileSnapshotId),
    resultId: readUuid(value.resultId),
    reviewable,
    reviewDisposition: disposition as SourcingReviewDisposition,
    strategyVersionId: readUuid(value.strategyVersionId),
    unavailableReason: reason as SourcingReviewUnavailableReason | null,
  });
}

function isWellFormed(command: SourcingReviewFacetsCommand): boolean {
  return (
    typeof command.includeProfiles === "boolean" &&
    typeof command.includeCriteria === "boolean" &&
    canonicalUuidPattern.test(command.actorMemberId) &&
    canonicalUuidPattern.test(command.actorAuthUserId) &&
    canonicalUuidPattern.test(command.roleId) &&
    canonicalUuidPattern.test(command.runId) &&
    Array.isArray(command.resultIds) &&
    command.resultIds.length <= sourcingReviewFacetsMaximumResultIds &&
    command.resultIds.every(
      (resultId) =>
        typeof resultId === "string" && canonicalUuidPattern.test(resultId),
    )
  );
}

export function createSourcingReviewFacetsRepository(
  execute: SourcingReviewFacetsQueryExecutor,
  createError: () => Error = () =>
    new Error("Sourcing review facets database unavailable."),
): SourcingReviewFacetsPort {
  return Object.freeze({
    async loadSourcingRunReviewFacets(
      command: SourcingReviewFacetsCommand,
    ): Promise<SourcingReviewFacetsOutcome> {
      try {
        if (!isWellFormed(command)) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows =
          await execute`select outcome, run_json as "runJson", row_json as "rowJson"
          from private.load_sourcing_run_review_facets(${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
            ${command.roleId}::uuid, ${command.runId}::uuid, ${command.resultIds}::uuid[], ${command.includeProfiles}::boolean,
            ${command.includeCriteria}::boolean)`;
        if (!Array.isArray(rows) || rows.length === 0) {
          throw new Error("Empty review facets result.");
        }
        for (const row of rows) {
          if (!isRecord(row) || !hasExactKeys(row, queryKeys)) {
            throw new Error("Invalid review facets result shape.");
          }
        }
        const first = rows[0] as Record<string, unknown>;
        if (typeof first.outcome !== "string") {
          throw new Error("Invalid review facets outcome.");
        }
        if (first.outcome !== "loaded") {
          if (
            rows.length !== 1 ||
            !refusals.has(first.outcome) ||
            first.runJson !== null ||
            first.rowJson !== null
          ) {
            throw new Error("Invalid review facets refusal.");
          }
          return Object.freeze({
            outcome: first.outcome as Exclude<
              SourcingReviewFacetsOutcome["outcome"],
              "loaded"
            >,
          });
        }
        if (first.rowJson !== null) {
          throw new Error("Review facets run row carries a result row.");
        }
        const run = readRun(first.runJson, command.runId);
        const facetRows = rows.slice(1).map((row) => {
          const record = row as Record<string, unknown>;
          if (record.outcome !== "loaded" || record.runJson !== null) {
            throw new Error("Invalid review facets row envelope.");
          }
          return readRow(
            record.rowJson,
            command.includeProfiles,
            command.includeCriteria,
          );
        });
        return Object.freeze({
          outcome: "loaded" as const,
          rows: Object.freeze(facetRows),
          run,
        });
      } catch {
        throw createError();
      }
    },
  });
}
