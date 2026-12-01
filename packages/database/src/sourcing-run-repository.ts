import { sourcingScanStopReasons } from "@provena/application";
import type {
  ClaimSourcingChecklistRescorePortResult,
  ClaimSourcingRunPortResult,
  ClaimSourcingScanPagePortResult,
  CompleteSourcingChecklistRescorePortResult,
  CompleteSourcingRunPortResult,
  FindRequestedSourcingRunCommand,
  FindRequestedSourcingRunResult,
  LoadSourcingRunResultsPagePortResult,
  MarkSourcingScanPageDispatchedPortResult,
  PersistSourcingChecklistRescoreChunkPortResult,
  PersistSourcingRunChunkPortResult,
  RequestedSourcingRunLookupPort,
  RequestSourcingRunCommand,
  RequestSourcingRunPortResult,
  RequestSourcingRunRescoreCommand,
  RequestSourcingRunRescorePortResult,
  SettleSourcingScanPageCommand,
  SettleSourcingScanPagePortResult,
  SourcingChecklistRescoreBatchRow,
  SourcingChecklistRescorePort,
  SourcingRunClaim,
  SourcingRunFailFunctionCode,
  SourcingRunFailureCode,
  SourcingRunPort,
  SourcingRunResultAlsoIn,
  SourcingRunResultRow,
  SourcingRunResultsPageCommand,
  SourcingRunScanPort,
  SourcingRunScoredRow,
  SourcingScanStopReason,
  SourcingSignalScores,
  SourcingChecklistEvidence,
  StopSourcingRunCommand,
  StopSourcingRunPortResult,
} from "@provena/application";

import { upgradeChecklistEvidenceToV6 } from "./sourcing-checklist-evidence-upgrade.ts";
import { readSourcingRunSources } from "./sourcing-run-sources.ts";

/**
 * Adapts the guarded sourcing-run doors in `private` to the application
 * port, following `sourcing-chat-turn-repository.ts`.
 */

/**
 * S1 (PRO-300): the worker-only filtered-profile-snapshot redaction door,
 * following `SendingWebhookMaintenanceStore`'s own shape
 * (`sending-webhook-repository.ts`) -- a maintenance-only interface with no
 * application-layer port of its own, composed onto the same repository
 * object `createSourcingRunRepository` returns.
 */
export interface SourcingProfileRedactionStore {
  readonly redactExpiredFilteredProfileSnapshots: (
    request: Readonly<{ batchSize: number; now: Date }>,
  ) => Promise<number>;
  /**
   * PRO-645: the second redaction door, for the profile and the quotes of an
   * autonomous judge rejection nobody reviewed in 30 days. Returns how many
   * snapshots it blanked.
   */
  readonly redactExpiredAutonomousRejectProfiles: (
    request: Readonly<{ batchSize: number; now: Date }>,
  ) => Promise<number>;
}

/**
 * PRO-350: the worker-only calibration draw door. A maintenance-only interface
 * like `SourcingProfileRedactionStore`: the cron sweeps completed runs that
 * have no draw yet, and each call reports only counts.
 */
export interface SourcingLabelSampleStore {
  readonly drawSourcingLabelSamples: (
    request: Readonly<{ batchSize: number; perKind: number; now: Date }>,
  ) => Promise<Readonly<{ runsDrawn: number; samplesDrawn: number }>>;
}

export type SourcingRunQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactRows(value: unknown, keys: readonly string[]) {
  if (!Array.isArray(value) || value.length === 0) return null;
  const expected = [...keys].sort();
  for (const row of value) {
    if (
      !isRecord(row) ||
      Object.keys(row).length !== expected.length ||
      Object.keys(row)
        .sort()
        .some((key, index) => key !== expected[index])
    ) {
      return null;
    }
  }
  return value as Record<string, unknown>[];
}

function normalizeUuid(value: unknown): string | null {
  return typeof value === "string" && canonicalUuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function readUuid(value: unknown): string | null {
  return typeof value === "string" && canonicalUuidPattern.test(value)
    ? value
    : null;
}

function readNullableUuid(value: unknown): string | null | undefined {
  if (value === null) return null;
  return readUuid(value) ?? undefined;
}

function readTimestamp(value: unknown): Date | null {
  if (value === null) return null;
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error("Invalid sourcing run timestamp.");
  }
  return value;
}

/** PostgreSQL returns table timestamps as Date, but timestamps inside the
 * filtered reader's jsonb envelope arrive as ISO strings. */
function readJsonTimestamp(value: unknown): Date | null {
  if (value === null) return null;
  if (
    typeof value !== "string" ||
    !/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/u.test(
      value,
    )
  ) {
    throw new Error("Invalid sourcing run JSON timestamp.");
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error("Invalid sourcing run JSON timestamp.");
  }
  return parsed;
}

const requestKeys = [
  "blockingStrategyId",
  "companyId",
  "jobId",
  "outboxEventId",
  "outcome",
  "roleId",
  "runId",
  "runNumber",
  "wasReplayed",
] as const;

const requestRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "conflict",
  "continuation_unavailable",
  "invalid_request",
  "not_approved",
  "plan_exhausted",
  "plan_missing",
  "pool_changed",
  "role_brain_not_approved",
  "role_locked",
  "role_not_found",
  "thread_archived",
  "thread_not_found",
  "thread_required",
]);

const sourcingRunPoolAsOfDatePattern = /^\d{4}-\d{2}-\d{2}$/u;

function mapRequest(value: unknown): RequestSourcingRunPortResult {
  const rows = exactRows(value, requestKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing run request result.");
  }
  const row = rows[0]!;
  // A reused idempotency key against a changed request (a stale double
  // submission) has no dedicated application outcome: it reads as an
  // ordinary conflict, which the same "mint a fresh key and retry" recovery
  // already covers.
  if (row.outcome === "idempotency_conflict") {
    return Object.freeze({ outcome: "conflict" as const });
  }
  // The Role runs one search at a time across threads; the refusal names the
  // thread that owns the open one.
  if (row.outcome === "run_active") {
    const blockingStrategyId = readNullableUuid(row.blockingStrategyId);
    if (blockingStrategyId === undefined) {
      throw new Error("Invalid sourcing run request result.");
    }
    return Object.freeze({
      blockingStrategyId,
      outcome: "run_active" as const,
    });
  }
  if (typeof row.outcome === "string" && requestRefusals.has(row.outcome)) {
    return Object.freeze({
      outcome: row.outcome as Exclude<
        RequestSourcingRunPortResult["outcome"],
        "created" | "replayed" | "run_active"
      >,
    });
  }
  const runId = readUuid(row.runId);
  const jobId = readUuid(row.jobId);
  const roleId = readUuid(row.roleId);
  const companyId = readUuid(row.companyId);
  const outboxEventId = readNullableUuid(row.outboxEventId);
  if (
    (row.outcome !== "created" && row.outcome !== "replayed") ||
    runId === null ||
    jobId === null ||
    roleId === null ||
    companyId === null ||
    outboxEventId === undefined ||
    (row.outcome === "created" && outboxEventId === null) ||
    typeof row.runNumber !== "number" ||
    !Number.isSafeInteger(row.runNumber) ||
    typeof row.wasReplayed !== "boolean" ||
    row.wasReplayed !== (row.outcome === "replayed")
  ) {
    throw new Error("Invalid sourcing run request result.");
  }
  return Object.freeze({
    companyId,
    jobId,
    outboxEventId,
    outcome: row.outcome,
    roleId,
    runId,
    runNumber: row.runNumber,
    wasReplayed: row.wasReplayed,
  });
}

const findKeys = [
  "companyId",
  "jobId",
  "outcome",
  "roleId",
  "runId",
  "runNumber",
] as const;

function mapFind(value: unknown): FindRequestedSourcingRunResult {
  const rows = exactRows(value, findKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid requested sourcing run result.");
  }
  const row = rows[0]!;
  if (
    row.outcome === "actor_forbidden" ||
    row.outcome === "invalid_request" ||
    row.outcome === "not_found"
  ) {
    return Object.freeze({ outcome: row.outcome });
  }
  const runId = readUuid(row.runId);
  const jobId = readUuid(row.jobId);
  const roleId = readUuid(row.roleId);
  const companyId = readUuid(row.companyId);
  if (
    row.outcome !== "found" ||
    runId === null ||
    jobId === null ||
    roleId === null ||
    companyId === null ||
    typeof row.runNumber !== "number" ||
    !Number.isSafeInteger(row.runNumber)
  ) {
    throw new Error("Invalid requested sourcing run result.");
  }
  // A run found by its key is a run an earlier request made: reported as the
  // door reports a replay, with no new outbox row to wake.
  return Object.freeze({
    outcome: "found" as const,
    run: Object.freeze({
      companyId,
      jobId,
      outboxEventId: null,
      roleId,
      runId,
      runNumber: row.runNumber,
      wasReplayed: true,
    }),
  });
}

const stopOutcomes = [
  "actor_forbidden",
  "already_finished",
  "already_stopped",
  "invalid_request",
  "not_found",
  "not_stoppable",
  "role_locked",
  "role_not_found",
  "stopped",
] as const;

function mapStop(
  value: unknown,
  command: StopSourcingRunCommand,
): StopSourcingRunPortResult {
  const rows = exactRows(value, ["outcome", "runId"]);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing run stop result.");
  }
  const row = rows[0]!;
  const runId = readNullableUuid(row.runId);
  if (
    typeof row.outcome !== "string" ||
    !stopOutcomes.includes(row.outcome as (typeof stopOutcomes)[number]) ||
    runId === undefined
  ) {
    throw new Error("Invalid sourcing run stop result.");
  }
  const outcome = row.outcome as StopSourcingRunPortResult["outcome"];
  if (outcome === "stopped" || outcome === "already_stopped") {
    if (runId !== command.runId.toLowerCase()) {
      throw new Error("Invalid sourcing run stop result.");
    }
  } else if (runId !== null && runId !== command.runId.toLowerCase()) {
    throw new Error("Invalid sourcing run stop result.");
  }
  return Object.freeze({ outcome, runId });
}

function mapRescore(value: unknown): RequestSourcingRunRescorePortResult {
  const rows = exactRows(value, [
    "outcome",
    "runId",
    "jobId",
    "wasReplayed",
    "outboxEventId",
  ]);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing rescore result.");
  }
  const row = rows[0]!;
  const allowed = [
    "created",
    "replayed",
    "already_complete",
    "completed",
    "actor_forbidden",
    "invalid_request",
    "role_not_found",
    "role_inactive",
    "run_not_found",
    "run_active",
    "source_unavailable",
    "not_repairable",
    "conflict",
  ] as const;
  if (
    typeof row.outcome !== "string" ||
    !allowed.includes(row.outcome as (typeof allowed)[number]) ||
    typeof row.wasReplayed !== "boolean"
  )
    throw new Error("Invalid sourcing rescore result.");
  const runId = readNullableUuid(row.runId);
  const jobId = readNullableUuid(row.jobId);
  const outboxEventId = readNullableUuid(row.outboxEventId);
  if (
    runId === undefined ||
    jobId === undefined ||
    outboxEventId === undefined
  ) {
    throw new Error("Invalid sourcing rescore result.");
  }
  return Object.freeze({
    outcome: row.outcome as RequestSourcingRunRescorePortResult["outcome"],
    runId,
    jobId,
    wasReplayed: row.wasReplayed,
    outboxEventId,
  });
}

const claimKeys = [
  "claimToken",
  "companyId",
  "jobId",
  "leaseExpiresAt",
  "outcome",
  "requestedBatchSize",
  "roleId",
  "runId",
  "specJson",
] as const;

const claimSettledOutcomes: ReadonlySet<string> = new Set([
  "abandoned",
  "already_settled",
  "busy",
  "not_found",
  "rate_limited",
  "role_inactive",
]);

function mapClaim(value: unknown): ClaimSourcingRunPortResult {
  const rows = exactRows(value, claimKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing run claim result.");
  }
  const row = rows[0]!;
  if (
    typeof row.outcome === "string" &&
    claimSettledOutcomes.has(row.outcome)
  ) {
    return Object.freeze({
      outcome: row.outcome as ClaimSourcingRunPortResult["outcome"] &
        (
          | "abandoned"
          | "already_settled"
          | "busy"
          | "not_found"
          | "rate_limited"
          | "role_inactive"
        ),
    });
  }
  if (row.outcome !== "claimed") {
    throw new Error("Invalid sourcing run claim result.");
  }
  const jobId = readUuid(row.jobId);
  const runId = readUuid(row.runId);
  const roleId = readUuid(row.roleId);
  const companyId = readUuid(row.companyId);
  const claimToken = readUuid(row.claimToken);
  if (
    jobId === null ||
    runId === null ||
    roleId === null ||
    companyId === null ||
    claimToken === null ||
    typeof row.requestedBatchSize !== "number" ||
    !isRecord(row.specJson) ||
    row.specJson === null
  ) {
    throw new Error("Invalid sourcing run claim result.");
  }
  const claim: SourcingRunClaim = Object.freeze({
    claimToken,
    companyId,
    jobId,
    requestedBatchSize:
      row.requestedBatchSize as SourcingRunClaim["requestedBatchSize"],
    roleId,
    runId,
    specJson: row.specJson,
  });
  return Object.freeze({ claim, outcome: "claimed" as const });
}

function mapOutcomeOnly<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T {
  const rows = exactRows(value, ["outcome"]);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing run command result.");
  }
  const outcome = rows[0]!.outcome;
  if (
    typeof outcome !== "string" ||
    !(allowed as readonly string[]).includes(outcome)
  ) {
    throw new Error("Invalid sourcing run command result.");
  }
  return outcome as T;
}

const chunkKeys = [
  "identityConflictCount",
  "outcome",
  "persistedCount",
  "runDuplicateCount",
] as const;

function mapChunk(value: unknown): PersistSourcingRunChunkPortResult {
  const rows = exactRows(value, chunkKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing run chunk result.");
  }
  const row = rows[0]!;
  if (row.outcome === "lease_expired" || row.outcome === "stale") {
    return Object.freeze({
      identityConflictCount: 0,
      outcome: row.outcome,
      persistedCount: 0,
      runDuplicateCount: 0,
    });
  }
  if (
    row.outcome !== "persisted" ||
    typeof row.persistedCount !== "number" ||
    typeof row.identityConflictCount !== "number" ||
    typeof row.runDuplicateCount !== "number"
  ) {
    throw new Error("Invalid sourcing run chunk result.");
  }
  return Object.freeze({
    identityConflictCount: row.identityConflictCount,
    outcome: "persisted" as const,
    persistedCount: row.persistedCount,
    runDuplicateCount: row.runDuplicateCount,
  });
}

const completeKeys = ["netNewCount", "outcome", "runId"] as const;

function mapComplete(value: unknown): CompleteSourcingRunPortResult {
  const rows = exactRows(value, completeKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing run completion result.");
  }
  const row = rows[0]!;
  if (
    row.outcome === "stale" ||
    row.outcome === "lease_expired" ||
    row.outcome === "role_inactive"
  ) {
    return Object.freeze({
      netNewCount: null,
      outcome: row.outcome,
      runId: null,
    });
  }
  if (
    row.outcome !== "completed" &&
    row.outcome !== "evaluating" &&
    row.outcome !== "replayed"
  ) {
    throw new Error("Invalid sourcing run completion result.");
  }
  const runId = readUuid(row.runId);
  if (runId === null || typeof row.netNewCount !== "number") {
    throw new Error("Invalid sourcing run completion result.");
  }
  return Object.freeze({
    netNewCount: row.netNewCount,
    outcome: row.outcome,
    runId,
  });
}

const resultsPageKeys = [
  "companyOptionsJson",
  "outcome",
  "paginationJson",
  "rowsJson",
  "runJson",
] as const;

const eligibilities: ReadonlySet<string> = new Set([
  "eligible",
  "suppressed",
  "recent_contact",
  "duplicate",
  "error",
  "awaiting_judgement",
]);

/**
 * A shallow structural check, not a full re-validation: the database package
 * may not import `@provena/contracts` (the dependency-cruiser package
 * boundaries forbid it), and `signal_scores_json` is a `security definer`
 * function's own JSON output the application layer already produced and
 * validated once, through `sourcingSignalScoresSchema`, before it was ever
 * persisted -- this only proves the shape survived the round trip.
 */
function readSignalScores(value: unknown): SourcingSignalScores {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    !Array.isArray(value.criteria) ||
    typeof value.judgementPending !== "number" ||
    !isRecord(value.facts) ||
    !isRecord(value.facts.tenure) ||
    !isRecord(value.facts.trajectory)
  ) {
    throw new Error("Invalid sourcing run signal scores.");
  }
  return value as unknown as SourcingSignalScores;
}

function hasKeys(
  value: unknown,
  keys: readonly string[],
): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function validCompanyToken(value: string): boolean {
  if (value === "unknown") return true;
  if (!value.startsWith("name:")) return false;
  const name = value.slice(5);
  return (
    name.length > 0 &&
    Array.from(name).length <= 300 &&
    name.replace(/^ +| +$/gu, "") === name &&
    !/[\u0000-\u001f\u007f]/u.test(name)
  );
}

const resultRowKeys = [
  "alsoIn",
  "resultId",
  "candidacyId",
  "currentCompanyName",
  "currentTitle",
  "eligibility",
  "fullName",
  "fullyScored",
  "headline",
  "linkedinUrl",
  "matchRank",
  "matchScore",
  "providerRank",
  "rankingReason",
  "signalScores",
  "tier",
  "evaluationKind",
  "evaluatedScore",
  "band",
  "checklistEvidence",
  "displayedScore",
  "scoringState",
  "notFullyScored",
] as const;

const checklistBands: ReadonlySet<string> = new Set(["match", "near_miss"]);
const checklistRequirementStatuses: ReadonlySet<string> = new Set([
  "pass",
  "near",
  "fail",
  "unverified",
  "pending_judgement",
]);

const checklistJudgementStates: ReadonlySet<string> = new Set([
  "complete",
  "unavailable",
  "none",
]);

/**
 * A shallow structural check, mirroring `readSignalScores`'s own rationale:
 * the database package cannot import `@provena/contracts`'
 * `sourcingChecklistEvidenceSchema`, and this JSON already passed that exact
 * schema once, in the application layer, before persistence.
 *
 * Accepts a historical v1 row (no growth or definition keys), a v2 row, a v3
 * row (S6: a per-requirement `judgement` and a top-level `judgement.state`)
 * a v4 row (PRO-308: eight more per-requirement detail keys), a v5 row
 * (PRO-316: `companyRoundOn`), a v6 row (PRO-343: the envelope's
 * `evaluatorVersion`) or a v7 row (PRO-481), which is returned unchanged.
 * Every older row is upgraded to v6 at this one read boundary -- new detail
 * keys null, `evaluatorVersion` null (the evaluator was not versioned yet),
 * and for v1/v2 every requirement's `judgement` null with top-level state
 * "none" -- because `SourcingChecklistEvidence` denotes v6 everywhere else in
 * this codebase, so every other reader sees v6 only.
 */
export function readChecklistEvidence(
  value: unknown,
): SourcingChecklistEvidence {
  if (
    !isRecord(value) ||
    (value.schemaVersion !== 1 &&
      value.schemaVersion !== 2 &&
      value.schemaVersion !== 3 &&
      value.schemaVersion !== 4 &&
      value.schemaVersion !== 5 &&
      value.schemaVersion !== 6 &&
      value.schemaVersion !== 7) ||
    typeof value.closeness !== "number" ||
    value.closeness < 0 ||
    value.closeness > 1 ||
    !Array.isArray(value.requirements) ||
    value.requirements.some((requirement) => {
      if (!isRecord(requirement) || !isRecord(requirement.evidence)) {
        return true;
      }
      return (
        typeof requirement.id !== "string" ||
        typeof requirement.status !== "string" ||
        !checklistRequirementStatuses.has(requirement.status) ||
        (requirement.closeness !== null &&
          (typeof requirement.closeness !== "number" ||
            requirement.closeness < 0 ||
            requirement.closeness > 1)) ||
        ((value.schemaVersion as number) >= 3 &&
          requirement.judgement !== null &&
          !isRecord(requirement.judgement))
      );
    }) ||
    ((value.schemaVersion as number) >= 3 &&
      (!isRecord(value.judgement) ||
        typeof value.judgement.state !== "string" ||
        !checklistJudgementStates.has(value.judgement.state))) ||
    (value.schemaVersion === 6 &&
      value.evaluatorVersion !== null &&
      !(
        typeof value.evaluatorVersion === "number" &&
        Number.isSafeInteger(value.evaluatorVersion) &&
        value.evaluatorVersion >= 1
      )) ||
    (value.schemaVersion === 7 &&
      !(
        typeof value.evaluatorVersion === "number" &&
        Number.isSafeInteger(value.evaluatorVersion) &&
        value.evaluatorVersion >= 2
      ))
  ) {
    throw new Error("Invalid checklist evidence.");
  }
  // Version 7 (PRO-481) is passed through whole: its shape belongs to the
  // contracts that write it, and nothing here needs to upgrade it.
  if (value.schemaVersion === 6 || value.schemaVersion === 7) {
    return value as unknown as SourcingChecklistEvidence;
  }
  return upgradeChecklistEvidenceToV6(value, {
    addJudgement: (value.schemaVersion as number) < 3,
    addV2Detail: value.schemaVersion === 1,
    evaluatorVersion: null,
  });
}

const alsoInKeys = [
  "decision",
  "runId",
  "runNumber",
  "strategyId",
  "threadNumber",
  "threadTitle",
] as const;
const alsoInDecisions: ReadonlySet<string> = new Set([
  "approved",
  "pending",
  "rejected",
  "skipped",
]);

/**
 * PRO-327. The overlap facet is all-or-nothing about its origin: either the
 * thread and run that opened the Candidacy are all named, with a decision, or
 * none of the six is.
 */
function readAlsoIn(value: unknown): SourcingRunResultAlsoIn | null {
  if (value === null) return null;
  if (!hasKeys(value, alsoInKeys)) throw new Error("Invalid also-in facet.");
  if (value.runId === null) {
    if (
      value.decision !== null ||
      value.runNumber !== null ||
      value.strategyId !== null ||
      value.threadNumber !== null ||
      value.threadTitle !== null
    ) {
      throw new Error("Invalid also-in facet.");
    }
    return Object.freeze({
      decision: null,
      runId: null,
      runNumber: null,
      strategyId: null,
      threadNumber: null,
      threadTitle: null,
    });
  }
  const runId = readUuid(value.runId);
  const strategyId = readUuid(value.strategyId);
  if (
    runId === null ||
    strategyId === null ||
    typeof value.decision !== "string" ||
    !alsoInDecisions.has(value.decision) ||
    !Number.isSafeInteger(value.runNumber) ||
    (value.runNumber as number) < 1 ||
    !Number.isSafeInteger(value.threadNumber) ||
    (value.threadNumber as number) < 1 ||
    (value.threadTitle !== null && typeof value.threadTitle !== "string")
  ) {
    throw new Error("Invalid also-in facet.");
  }
  return Object.freeze({
    decision: value.decision as NonNullable<
      SourcingRunResultAlsoIn["decision"]
    >,
    runId,
    runNumber: value.runNumber as number,
    strategyId,
    threadNumber: value.threadNumber as number,
    threadTitle: value.threadTitle as string | null,
  });
}

function readResultRow(value: unknown): SourcingRunResultRow {
  if (
    !hasKeys(value, resultRowKeys) ||
    typeof value.fullName !== "string" ||
    !Number.isSafeInteger(value.providerRank) ||
    (value.providerRank as number) < 1 ||
    !Number.isSafeInteger(value.matchRank) ||
    (value.matchRank as number) < 1 ||
    typeof value.eligibility !== "string" ||
    !eligibilities.has(value.eligibility) ||
    typeof value.fullyScored !== "boolean" ||
    (value.scoringState !== null && value.scoringState !== "pending") ||
    (value.scoringState === "pending") !==
      (value.eligibility === "awaiting_judgement") ||
    typeof value.notFullyScored !== "boolean" ||
    (value.notFullyScored && !value.fullyScored)
  ) {
    throw new Error("Invalid sourcing result row.");
  }
  const resultId = readUuid(value.resultId);
  const candidacyId = readNullableUuid(value.candidacyId);
  if (
    resultId === null ||
    candidacyId === undefined ||
    (value.currentCompanyName !== null &&
      (typeof value.currentCompanyName !== "string" ||
        value.currentCompanyName.length > 300)) ||
    (value.currentTitle !== null && typeof value.currentTitle !== "string") ||
    (value.headline !== null && typeof value.headline !== "string") ||
    (value.linkedinUrl !== null && typeof value.linkedinUrl !== "string") ||
    (value.matchScore !== null &&
      (typeof value.matchScore !== "number" ||
        !Number.isFinite(value.matchScore))) ||
    (value.rankingReason !== null && typeof value.rankingReason !== "string")
  ) {
    throw new Error("Invalid sourcing result row.");
  }
  const kind = value.evaluationKind;
  const score = value.evaluatedScore;
  const tier = value.tier;
  if (
    kind !== null &&
    kind !== "judgement" &&
    kind !== "deterministic" &&
    kind !== "not_ranked" &&
    kind !== "checklist"
  )
    throw new Error("Invalid sourcing evaluation kind.");
  if (
    (value.eligibility !== "eligible" && value.fullyScored) ||
    (value.fullyScored && kind === null) ||
    (!value.fullyScored &&
      (kind !== null ||
        score !== null ||
        tier !== null ||
        value.rankingReason !== null)) ||
    (kind === "not_ranked" && (score !== null || tier !== null)) ||
    ((kind === "judgement" || kind === "deterministic") &&
      (typeof score !== "number" ||
        !Number.isFinite(score) ||
        score < 0 ||
        score > 100 ||
        !Number.isInteger(tier) ||
        tier !== (score >= 80 ? 1 : score >= 50 ? 2 : 3))) ||
    // S1 (PRO-300): a checklist row's tier is its band (1 for match, 2 for
    // near_miss), never the judgement/deterministic score buckets -- the
    // band/checklistEvidence check below independently confirms the band
    // itself is valid. PRO-302 S3 follow-up: `candidate_evaluations_kind_
    // check` allows a `checklist` row's own `score` to be null (a spec with
    // no ranking criteria has nothing to compute one from -- `matchScore`
    // stays null exactly as F7 documents), so this reader must accept that
    // combination too rather than treating every checklist row as scored.
    (kind === "checklist" &&
      ((score !== null &&
        (typeof score !== "number" ||
          !Number.isFinite(score) ||
          score < 0 ||
          score > 100)) ||
        (tier !== 1 && tier !== 2)))
  ) {
    throw new Error("Invalid sourcing evaluation evidence.");
  }
  // S1 (PRO-300): band and checklistEvidence carry or clear together -- the
  // filtered page never returns a Hidden (`band = 'hidden'`) row at all, so
  // only "match"/"near_miss"/null ever reach here. S6 (PRO-305): an
  // awaiting_judgement row carries a provisional band with no evidence yet
  // (no evaluation exists until it settles), so that pairing is exempt. A
  // duplicate or suppressed row keeps the band it was scanned into but is
  // settled at persistence and never evaluated, so it carries no evidence.
  const band = value.band;
  const awaitingJudgement = value.eligibility === "awaiting_judgement";
  const neverEvaluated = !awaitingJudgement && value.eligibility !== "eligible";
  if (
    (band !== null &&
      (typeof band !== "string" || !checklistBands.has(band))) ||
    (value.eligibility === "eligible" &&
      (band === null) !== (value.checklistEvidence === null)) ||
    (awaitingJudgement &&
      (band === null || value.checklistEvidence !== null)) ||
    (neverEvaluated && value.checklistEvidence !== null) ||
    (value.displayedScore !== null &&
      (typeof value.displayedScore !== "number" ||
        !Number.isFinite(value.displayedScore))) ||
    (value.matchScore === null) !== (value.displayedScore === null)
  ) {
    throw new Error("Invalid sourcing checklist band.");
  }
  // PRO-327: only a duplicate row can point at an existing Candidacy.
  const alsoIn = readAlsoIn(value.alsoIn);
  if (alsoIn !== null && value.eligibility !== "duplicate") {
    throw new Error("Invalid also-in facet.");
  }
  return Object.freeze({
    alsoIn,
    resultId,
    candidacyId,
    currentCompanyName: value.currentCompanyName as string | null,
    currentTitle: value.currentTitle as string | null,
    eligibility: value.eligibility as SourcingRunResultRow["eligibility"],
    evaluationKind: kind as SourcingRunResultRow["evaluationKind"],
    evaluatedScore: score as number | null,
    fullName: value.fullName,
    fullyScored: value.fullyScored,
    headline: value.headline as string | null,
    linkedinUrl: value.linkedinUrl as string | null,
    matchRank: value.matchRank as number,
    matchScore: value.matchScore as number | null,
    providerRank: value.providerRank as number,
    rankingReason: value.rankingReason as string | null,
    signalScores: readSignalScores(value.signalScores),
    tier: tier as number | null,
    band: band as SourcingRunResultRow["band"],
    checklistEvidence:
      value.checklistEvidence === null
        ? null
        : readChecklistEvidence(value.checklistEvidence),
    displayedScore: value.displayedScore as number | null,
    scoringState: value.scoringState as "pending" | null,
    notFullyScored: value.notFullyScored,
  });
}

const runSummaryKeys = [
  "id",
  "runNumber",
  "status",
  "batchSize",
  "returnedCount",
  "netNewCount",
  "failureCode",
  "createdAt",
  "completedAt",
  "eligibleCount",
  "scoredCount",
  "missingCount",
  "evaluationJobId",
  "judgementCriteriaCount",
  "kind",
  "matchCount",
  "nearMissCount",
  "hiddenCount",
  "pendingJudgementCount",
] as const;
const paginationKeys = [
  "page",
  "pageSize",
  "totalCount",
  "totalPages",
  "rangeStart",
  "rangeEnd",
  "hasPrevious",
  "hasNext",
] as const;

/** A paged checklist run has no fixed row ceiling: forty pages of one hundred
 * rows a run, plus every row a continuation carries. This is a sanity bound
 * on what the database returns, not a product limit (PRO-320; 500, the legacy
 * batch maximum, before). */
const maximumResultsRowCount = 100_000;

function mapResultsPage(
  value: unknown,
  requestedPageSize: 25 | 50 | 100,
  expectedRunId: string | null,
): LoadSourcingRunResultsPagePortResult {
  const rows = exactRows(value, resultsPageKeys);
  if (rows === null || rows.length !== 1)
    throw new Error("Invalid sourcing results envelope.");
  const envelope = rows[0]!;
  if (
    envelope.outcome === "actor_forbidden" ||
    envelope.outcome === "role_not_found" ||
    envelope.outcome === "run_not_found" ||
    envelope.outcome === "thread_not_found" ||
    envelope.outcome === "thread_required" ||
    envelope.outcome === "no_completed_run"
  ) {
    if (
      envelope.runJson !== null ||
      envelope.rowsJson !== null ||
      envelope.paginationJson !== null ||
      envelope.companyOptionsJson !== null
    )
      throw new Error("Invalid sourcing results refusal.");
    return Object.freeze({ outcome: envelope.outcome });
  }
  if (
    envelope.outcome !== "loaded" ||
    !hasKeys(envelope.runJson, runSummaryKeys) ||
    !hasKeys(envelope.paginationJson, paginationKeys) ||
    !Array.isArray(envelope.rowsJson) ||
    !Array.isArray(envelope.companyOptionsJson)
  )
    throw new Error("Invalid sourcing results envelope.");
  const run = envelope.runJson;
  const id = readUuid(run.id);
  const evaluationJobId = readNullableUuid(run.evaluationJobId);
  const createdAt = readJsonTimestamp(run.createdAt);
  const completedAt =
    run.completedAt === null ? null : readJsonTimestamp(run.completedAt);
  if (
    id === null ||
    (expectedRunId !== null && id !== expectedRunId) ||
    evaluationJobId === undefined ||
    createdAt === null ||
    (run.completedAt !== null && completedAt === null) ||
    !Number.isSafeInteger(run.runNumber) ||
    (run.status !== "completed" &&
      run.status !== "evaluating" &&
      run.status !== "failed") ||
    !Number.isSafeInteger(run.batchSize) ||
    !Number.isSafeInteger(run.returnedCount) ||
    !Number.isSafeInteger(run.netNewCount) ||
    !Number.isSafeInteger(run.eligibleCount) ||
    !Number.isSafeInteger(run.scoredCount) ||
    !Number.isSafeInteger(run.missingCount) ||
    !Number.isSafeInteger(run.judgementCriteriaCount) ||
    (run.kind !== "checklist" && run.kind !== "legacy") ||
    !Number.isSafeInteger(run.matchCount) ||
    !Number.isSafeInteger(run.nearMissCount) ||
    !Number.isSafeInteger(run.hiddenCount) ||
    !Number.isSafeInteger(run.pendingJudgementCount) ||
    (run.matchCount as number) < 0 ||
    (run.nearMissCount as number) < 0 ||
    (run.hiddenCount as number) < 0 ||
    (run.pendingJudgementCount as number) < 0 ||
    (run.kind === "legacy" &&
      ((run.matchCount as number) !== 0 ||
        (run.nearMissCount as number) !== 0 ||
        (run.hiddenCount as number) !== 0 ||
        (run.pendingJudgementCount as number) !== 0)) ||
    (run.runNumber as number) < 1 ||
    (run.batchSize as number) < 1 ||
    (run.returnedCount as number) < 0 ||
    (run.netNewCount as number) < 0 ||
    (run.eligibleCount as number) < 0 ||
    (run.scoredCount as number) < 0 ||
    (run.missingCount as number) < 0 ||
    (run.scoredCount as number) + (run.missingCount as number) !==
      run.eligibleCount ||
    (run.failureCode !== null && typeof run.failureCode !== "string")
  )
    throw new Error("Invalid sourcing run summary.");
  const pagination = envelope.paginationJson;
  if (
    !Number.isSafeInteger(pagination.page) ||
    !Number.isSafeInteger(pagination.pageSize) ||
    pagination.pageSize !== requestedPageSize ||
    !Number.isSafeInteger(pagination.totalCount) ||
    !Number.isSafeInteger(pagination.totalPages) ||
    !Number.isSafeInteger(pagination.rangeStart) ||
    !Number.isSafeInteger(pagination.rangeEnd) ||
    typeof pagination.hasPrevious !== "boolean" ||
    typeof pagination.hasNext !== "boolean"
  )
    throw new Error("Invalid sourcing pagination.");
  const totalCount = pagination.totalCount as number;
  const totalPages = pagination.totalPages as number;
  const page = pagination.page as number;
  const rangeStart = pagination.rangeStart as number;
  const rangeEnd = pagination.rangeEnd as number;
  if (
    totalCount < 0 ||
    totalCount > maximumResultsRowCount ||
    totalPages !== Math.ceil(totalCount / requestedPageSize) ||
    page < 1 ||
    page > Math.max(1, totalPages) ||
    rangeStart !==
      (totalCount === 0 ? 0 : (page - 1) * requestedPageSize + 1) ||
    rangeEnd !== Math.min(page * requestedPageSize, totalCount) ||
    pagination.hasPrevious !== page > 1 ||
    pagination.hasNext !== page < totalPages ||
    envelope.rowsJson.length !==
      (totalCount === 0 ? 0 : rangeEnd - rangeStart + 1)
  )
    throw new Error("Invalid sourcing pagination.");
  const resultRows = Object.freeze(envelope.rowsJson.map(readResultRow));
  if (
    new Set(resultRows.map((row) => row.resultId)).size !== resultRows.length ||
    resultRows.some(
      (row, index) =>
        index > 0 &&
        (row.matchRank < resultRows[index - 1]!.matchRank ||
          (row.matchRank === resultRows[index - 1]!.matchRank &&
            row.resultId <= resultRows[index - 1]!.resultId)),
    )
  )
    throw new Error("Invalid sourcing result ordering.");
  const seenOptions = new Set<string>();
  if (envelope.companyOptionsJson.length > maximumResultsRowCount)
    throw new Error("Invalid sourcing company options.");
  const options = Object.freeze(
    envelope.companyOptionsJson.map((option: unknown) => {
      if (
        !hasKeys(option, ["value", "label"]) ||
        typeof option.value !== "string" ||
        typeof option.label !== "string" ||
        option.label.length < 1 ||
        option.label.length > 300 ||
        !validCompanyToken(option.value) ||
        seenOptions.has(option.value)
      )
        throw new Error("Invalid sourcing company option.");
      seenOptions.add(option.value);
      return Object.freeze({ value: option.value, label: option.label });
    }),
  );
  return Object.freeze({
    outcome: "loaded" as const,
    rows: resultRows,
    companyOptions: options,
    pagination: Object.freeze({
      page,
      pageSize: requestedPageSize,
      totalCount,
      totalPages,
      rangeStart,
      rangeEnd,
      hasPrevious: pagination.hasPrevious as boolean,
      hasNext: pagination.hasNext as boolean,
    }),
    run: Object.freeze({
      id,
      runNumber: run.runNumber as number,
      status: run.status,
      batchSize: run.batchSize as number,
      returnedCount: run.returnedCount as number,
      netNewCount: run.netNewCount as number,
      failureCode: run.failureCode as string | null,
      createdAt,
      completedAt,
      eligibleCount: run.eligibleCount as number,
      scoredCount: run.scoredCount as number,
      missingCount: run.missingCount as number,
      evaluationJobId,
      judgementCriteriaCount: run.judgementCriteriaCount as number,
      kind: run.kind as "checklist" | "legacy",
      matchCount: run.matchCount as number,
      nearMissCount: run.nearMissCount as number,
      hiddenCount: run.hiddenCount as number,
      pendingJudgementCount: run.pendingJudgementCount as number,
      requestedByName: null,
      source: "crust_search" as const,
    }),
  });
}

function serializeRows(rows: readonly SourcingRunScoredRow[]): string {
  return JSON.stringify(rows);
}

// ---------------------------------------------------------------------------
// S2 (PRO-301): the checklist scan doors
// ---------------------------------------------------------------------------

const scanClaimKeys = [
  "outcome",
  "jobId",
  "runId",
  "roleId",
  "companyId",
  "pageId",
  "pageOrdinal",
  "pageSize",
  "cursorIn",
  "specJson",
  "claimToken",
  "leaseExpiresAt",
  "stopReason",
  "nextEligibleAt",
  "poolAsOfDate",
  "queryVariant",
  "remainingCostMicroUsd",
  "remainingCreditMilli",
  "variantIndex",
] as const;

const poolAsOfDatePattern = /^\d{4}-\d{2}-\d{2}$/u;

const scanClaimBareOutcomes: ReadonlySet<string> = new Set([
  "not_found",
  "already_settled",
  "role_inactive",
  "requester_inactive",
  "already_persisted",
  "ambiguous",
]);

function mapScanClaim(value: unknown): ClaimSourcingScanPagePortResult {
  const rows = exactRows(value, scanClaimKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing scan page claim result.");
  }
  const row = rows[0]!;
  if (
    typeof row.outcome === "string" &&
    scanClaimBareOutcomes.has(row.outcome)
  ) {
    return Object.freeze({
      outcome: row.outcome as ClaimSourcingScanPagePortResult["outcome"] &
        (
          | "already_persisted"
          | "already_settled"
          | "ambiguous"
          | "not_found"
          | "requester_inactive"
          | "role_inactive"
        ),
    });
  }
  if (row.outcome === "waiting") {
    const nextEligibleAt = readTimestamp(row.nextEligibleAt);
    if (!(nextEligibleAt instanceof Date)) {
      throw new Error("Invalid sourcing scan page claim result.");
    }
    return Object.freeze({
      nextEligibleAt: nextEligibleAt.toISOString(),
      outcome: "waiting" as const,
    });
  }
  if (row.outcome === "stop") {
    const claimToken = readUuid(row.claimToken);
    const jobId = readUuid(row.jobId);
    const runId = readUuid(row.runId);
    if (
      claimToken === null ||
      jobId === null ||
      runId === null ||
      typeof row.stopReason !== "string"
    ) {
      throw new Error("Invalid sourcing scan page claim result.");
    }
    if (!sourcingScanStopReasons.includes(row.stopReason as never)) {
      throw new Error("Invalid sourcing scan page claim result.");
    }
    return Object.freeze({
      claimToken,
      jobId,
      outcome: "stop" as const,
      runId,
      specJson: isRecord(row.specJson) ? row.specJson : null,
      stopReason: row.stopReason as SourcingScanStopReason,
    });
  }
  if (row.outcome !== "page") {
    throw new Error("Invalid sourcing scan page claim result.");
  }
  const claimToken = readUuid(row.claimToken);
  const companyId = readUuid(row.companyId);
  const jobId = readUuid(row.jobId);
  const pageId = readUuid(row.pageId);
  const roleId = readUuid(row.roleId);
  const runId = readUuid(row.runId);
  if (
    claimToken === null ||
    companyId === null ||
    jobId === null ||
    pageId === null ||
    roleId === null ||
    runId === null ||
    typeof row.pageOrdinal !== "number" ||
    typeof row.pageSize !== "number" ||
    (row.cursorIn !== null && typeof row.cursorIn !== "string") ||
    !isRecord(row.specJson) ||
    (row.poolAsOfDate !== null &&
      (typeof row.poolAsOfDate !== "string" ||
        !poolAsOfDatePattern.test(row.poolAsOfDate)))
  ) {
    throw new Error("Invalid sourcing scan page claim result.");
  }
  const page = {
    claimToken,
    companyId,
    cursorIn: row.cursorIn as string | null,
    jobId,
    outcome: "page" as const,
    pageId,
    pageOrdinal: row.pageOrdinal,
    pageSize: row.pageSize,
    poolAsOfDate: row.poolAsOfDate as string | null,
    roleId,
    runId,
    specJson: row.specJson,
  };
  // A Crust page names its credit headroom and no variant; an Exa page names
  // its dollar headroom and the query variant it issues, and the two never mix.
  if (row.variantIndex === null) {
    if (
      row.queryVariant !== null ||
      row.remainingCostMicroUsd !== null ||
      typeof row.remainingCreditMilli !== "number" ||
      !Number.isSafeInteger(row.remainingCreditMilli) ||
      row.remainingCreditMilli < 0
    ) {
      throw new Error("Invalid sourcing scan page claim result.");
    }
    return Object.freeze({
      ...page,
      remainingCostMicroUsd: null,
      remainingCreditMilli: row.remainingCreditMilli,
      variant: null,
    });
  }
  const remainingCostMicroUsd = Number(row.remainingCostMicroUsd);
  const variant = row.queryVariant;
  if (
    row.remainingCreditMilli !== null ||
    typeof row.variantIndex !== "number" ||
    !Number.isSafeInteger(row.variantIndex) ||
    row.variantIndex < 0 ||
    !Number.isSafeInteger(remainingCostMicroUsd) ||
    remainingCostMicroUsd < 0 ||
    !isRecord(variant) ||
    typeof variant.query !== "string" ||
    variant.query === "" ||
    typeof variant.numResults !== "number" ||
    !Number.isSafeInteger(variant.numResults) ||
    variant.numResults < 1 ||
    variant.numResults > 100
  ) {
    throw new Error("Invalid sourcing scan page claim result.");
  }
  return Object.freeze({
    ...page,
    remainingCostMicroUsd,
    remainingCreditMilli: null,
    variant: Object.freeze({
      index: row.variantIndex,
      numResults: variant.numResults,
      query: variant.query,
    }),
  });
}

const settleScanPageKeys = [
  "outcome",
  "scannedCount",
  "matchCount",
  "nearMissCount",
  "hiddenCount",
] as const;

function readNullableCount(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error("Invalid sourcing scan page settlement result.");
  }
  return value;
}

function mapSettleScanPage(value: unknown): SettleSourcingScanPagePortResult {
  const rows = exactRows(value, settleScanPageKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing scan page settlement result.");
  }
  const row = rows[0]!;
  if (
    row.outcome !== "persisted" &&
    row.outcome !== "failed" &&
    row.outcome !== "ambiguous" &&
    row.outcome !== "replayed" &&
    row.outcome !== "stale" &&
    row.outcome !== "lease_expired"
  ) {
    throw new Error("Invalid sourcing scan page settlement result.");
  }
  return Object.freeze({
    hiddenCount: readNullableCount(row.hiddenCount),
    matchCount: readNullableCount(row.matchCount),
    nearMissCount: readNullableCount(row.nearMissCount),
    outcome: row.outcome,
    scannedCount: readNullableCount(row.scannedCount),
  });
}

// ---------------------------------------------------------------------------
// S5a (PRO-303): checklist rescore doors. Named `checklistRescore`
// throughout, never bare `rescore`, since that word already names F13's
// scoring repair (`request_sourcing_run_rescore`/`mapRescore` above).
// ---------------------------------------------------------------------------

const checklistRescoreClaimKeys = [
  "outcome",
  "claimToken",
  "runId",
  "parentRunId",
  "roleId",
  "companyId",
  "specJson",
  "batchCount",
  "poolAsOfDate",
] as const;

const checklistRescoreClaimBareOutcomes: ReadonlySet<string> = new Set([
  "not_found",
  "already_settled",
  "role_inactive",
]);

function mapChecklistRescoreClaim(
  value: unknown,
): ClaimSourcingChecklistRescorePortResult {
  const rows = exactRows(value, checklistRescoreClaimKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing checklist rescore claim result.");
  }
  const row = rows[0]!;
  if (
    typeof row.outcome === "string" &&
    checklistRescoreClaimBareOutcomes.has(row.outcome)
  ) {
    return Object.freeze({
      outcome:
        row.outcome as ClaimSourcingChecklistRescorePortResult["outcome"] &
          ("already_settled" | "not_found" | "role_inactive"),
    });
  }
  if (row.outcome !== "claimed") {
    throw new Error("Invalid sourcing checklist rescore claim result.");
  }
  const claimToken = readUuid(row.claimToken);
  const runId = readUuid(row.runId);
  const parentRunId = readUuid(row.parentRunId);
  const roleId = readUuid(row.roleId);
  const companyId = readUuid(row.companyId);
  if (
    claimToken === null ||
    runId === null ||
    parentRunId === null ||
    roleId === null ||
    companyId === null ||
    !isRecord(row.specJson) ||
    typeof row.batchCount !== "number" ||
    !Number.isInteger(row.batchCount) ||
    row.batchCount < 0 ||
    (row.poolAsOfDate !== null &&
      (typeof row.poolAsOfDate !== "string" ||
        !poolAsOfDatePattern.test(row.poolAsOfDate)))
  ) {
    throw new Error("Invalid sourcing checklist rescore claim result.");
  }
  return Object.freeze({
    batchCount: row.batchCount,
    claimToken,
    companyId,
    outcome: "claimed" as const,
    parentRunId,
    poolAsOfDate: row.poolAsOfDate as string | null,
    remainingCreditMilli: row.remainingCreditMilli,
    roleId,
    runId,
    specJson: row.specJson,
  });
}

const checklistRescoreBatchRowKeys = [
  "sourcingRunResultId",
  "personId",
  "profileSnapshotId",
  "providerRank",
  "profileJson",
  "redacted",
] as const;

function mapChecklistRescoreBatchRows(
  value: unknown,
): readonly SourcingChecklistRescoreBatchRow[] {
  if (!Array.isArray(value)) {
    throw new Error("Invalid sourcing checklist rescore batch result.");
  }
  return Object.freeze(
    value.map((row) => {
      if (
        !isRecord(row) ||
        Object.keys(row).length !== checklistRescoreBatchRowKeys.length ||
        checklistRescoreBatchRowKeys.some((key) => !(key in row))
      ) {
        throw new Error("Invalid sourcing checklist rescore batch result.");
      }
      const sourcingRunResultId = readUuid(row.sourcingRunResultId);
      const personId = readUuid(row.personId);
      const profileSnapshotId = readUuid(row.profileSnapshotId);
      if (
        sourcingRunResultId === null ||
        personId === null ||
        profileSnapshotId === null ||
        (row.providerRank !== null && typeof row.providerRank !== "number") ||
        typeof row.redacted !== "boolean"
      ) {
        throw new Error("Invalid sourcing checklist rescore batch result.");
      }
      return Object.freeze({
        personId,
        profileJson: row.profileJson,
        profileSnapshotId,
        providerRank: row.providerRank as number | null,
        redacted: row.redacted,
        sourcingRunResultId,
      });
    }),
  );
}

const checklistRescoreChunkKeys = [
  "outcome",
  "persistedCount",
  "notRecheckedCount",
] as const;

const checklistRescoreChunkOutcomes: ReadonlySet<string> = new Set([
  "stale",
  "replayed",
  "persisted",
]);

function mapChecklistRescoreChunk(
  value: unknown,
): PersistSourcingChecklistRescoreChunkPortResult {
  const rows = exactRows(value, checklistRescoreChunkKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing checklist rescore chunk result.");
  }
  const row = rows[0]!;
  if (
    typeof row.outcome !== "string" ||
    !checklistRescoreChunkOutcomes.has(row.outcome)
  ) {
    throw new Error("Invalid sourcing checklist rescore chunk result.");
  }
  return Object.freeze({
    notRecheckedCount: readNullableCount(row.notRecheckedCount),
    outcome:
      row.outcome as PersistSourcingChecklistRescoreChunkPortResult["outcome"],
    persistedCount: readNullableCount(row.persistedCount),
  });
}

const checklistRescoreCompleteKeys = [
  "outcome",
  "runId",
  "matchCount",
  "nearMissCount",
  "hiddenCount",
  "notRecheckedCount",
] as const;

const checklistRescoreCompleteOutcomes: ReadonlySet<string> = new Set([
  "replayed",
  "stale",
  "completed",
  "evaluating",
]);

function mapChecklistRescoreComplete(
  value: unknown,
): CompleteSourcingChecklistRescorePortResult {
  const rows = exactRows(value, checklistRescoreCompleteKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid sourcing checklist rescore completion result.");
  }
  const row = rows[0]!;
  if (
    typeof row.outcome !== "string" ||
    !checklistRescoreCompleteOutcomes.has(row.outcome)
  ) {
    throw new Error("Invalid sourcing checklist rescore completion result.");
  }
  return Object.freeze({
    hiddenCount: readNullableCount(row.hiddenCount),
    matchCount: readNullableCount(row.matchCount),
    nearMissCount: readNullableCount(row.nearMissCount),
    notRecheckedCount: readNullableCount(row.notRecheckedCount),
    outcome:
      row.outcome as CompleteSourcingChecklistRescorePortResult["outcome"],
    runId: readNullableUuid(row.runId) ?? null,
  });
}

export function createSourcingRunRepository(
  execute: SourcingRunQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Sourcing run database unavailable."),
): SourcingRunPort &
  RequestedSourcingRunLookupPort &
  SourcingProfileRedactionStore &
  SourcingLabelSampleStore &
  // `recordCompanyCreditsUsed` (S3, PRO-302) is implemented by
  // `client.ts`'s `companyFacts` repository instead, never by this one --
  // see that method's own doc comment on `SourcingRunScanPort`.
  Omit<SourcingRunScanPort, "recordCompanyCreditsUsed"> &
  SourcingChecklistRescorePort {
  return Object.freeze({
    async redactExpiredFilteredProfileSnapshots(
      request: Readonly<{ batchSize: number; now: Date }>,
    ) {
      try {
        if (
          !Number.isInteger(request.batchSize) ||
          request.batchSize < 1 ||
          request.batchSize > 250 ||
          !(request.now instanceof Date) ||
          Number.isNaN(request.now.getTime())
        ) {
          throw new Error("Invalid filtered profile snapshot redaction input.");
        }
        const rows = await execute`
          select redacted_count as "redactedCount"
          from private.redact_expired_filtered_profile_snapshots(
            ${request.batchSize}::pg_catalog.int4,
            ${request.now}::pg_catalog.timestamptz
          )
        `;
        const parsed = exactRows(rows, ["redactedCount"]);
        if (
          parsed === null ||
          parsed.length !== 1 ||
          !Number.isInteger(parsed[0]!.redactedCount) ||
          (parsed[0]!.redactedCount as number) < 0
        ) {
          throw new Error(
            "Invalid filtered profile snapshot redaction result.",
          );
        }
        return parsed[0]!.redactedCount as number;
      } catch {
        throw createError();
      }
    },
    async redactExpiredAutonomousRejectProfiles(
      request: Readonly<{ batchSize: number; now: Date }>,
    ) {
      try {
        if (
          !Number.isInteger(request.batchSize) ||
          request.batchSize < 1 ||
          request.batchSize > 250 ||
          !(request.now instanceof Date) ||
          Number.isNaN(request.now.getTime())
        ) {
          throw new Error("Invalid autonomous reject profile redaction input.");
        }
        const rows = await execute`
          select redacted_count as "redactedCount"
          from private.redact_expired_autonomous_reject_profiles_v3(
            ${request.batchSize}::pg_catalog.int4,
            ${request.now}::pg_catalog.timestamptz
          )
        `;
        const parsed = exactRows(rows, ["redactedCount"]);
        if (
          parsed === null ||
          parsed.length !== 1 ||
          !Number.isInteger(parsed[0]!.redactedCount) ||
          (parsed[0]!.redactedCount as number) < 0 ||
          (parsed[0]!.redactedCount as number) > request.batchSize
        ) {
          throw new Error(
            "Invalid autonomous reject profile redaction result.",
          );
        }
        return parsed[0]!.redactedCount as number;
      } catch {
        throw createError();
      }
    },
    async drawSourcingLabelSamples(
      request: Readonly<{ batchSize: number; perKind: number; now: Date }>,
    ) {
      try {
        if (
          !Number.isInteger(request.batchSize) ||
          request.batchSize < 1 ||
          request.batchSize > 50 ||
          !Number.isInteger(request.perKind) ||
          request.perKind < 1 ||
          request.perKind > 50 ||
          !(request.now instanceof Date) ||
          Number.isNaN(request.now.getTime())
        ) {
          throw new Error("Invalid sourcing label sample draw input.");
        }
        const rows = await execute`
          select runs_drawn as "runsDrawn", samples_drawn as "samplesDrawn"
          from private.draw_sourcing_label_samples(
            ${request.batchSize}::pg_catalog.int4,
            ${request.perKind}::pg_catalog.int4,
            ${request.now}::pg_catalog.timestamptz
          )
        `;
        const parsed = exactRows(rows, ["runsDrawn", "samplesDrawn"]);
        if (
          parsed === null ||
          parsed.length !== 1 ||
          !Number.isInteger(parsed[0]!.runsDrawn) ||
          (parsed[0]!.runsDrawn as number) < 0 ||
          !Number.isInteger(parsed[0]!.samplesDrawn) ||
          (parsed[0]!.samplesDrawn as number) < 0
        ) {
          throw new Error("Invalid sourcing label sample draw result.");
        }
        return Object.freeze({
          runsDrawn: parsed[0]!.runsDrawn as number,
          samplesDrawn: parsed[0]!.samplesDrawn as number,
        });
      } catch {
        throw createError();
      }
    },
    async stopSourcingRun(command: StopSourcingRunCommand) {
      try {
        const identifiers = [
          command.actorMemberId,
          command.actorAuthUserId,
          command.roleId,
          command.runId,
          command.correlationId,
        ].map(normalizeUuid);
        if (identifiers.some((value) => value === null)) {
          return Object.freeze({
            outcome: "invalid_request" as const,
            runId: null,
          });
        }
        const rows = await execute`
          select outcome, run_id as "runId"
          from private.stop_sourcing_run(
            ${identifiers[0]}::pg_catalog.uuid,
            ${identifiers[1]}::pg_catalog.uuid,
            ${identifiers[2]}::pg_catalog.uuid,
            ${identifiers[3]}::pg_catalog.uuid,
            ${identifiers[4]}::pg_catalog.uuid)
        `;
        return mapStop(rows, command);
      } catch {
        throw createError();
      }
    },
    async requestSourcingRunRescore(command: RequestSourcingRunRescoreCommand) {
      try {
        const identifiers = [
          command.actorMemberId,
          command.actorAuthUserId,
          command.roleId,
          command.runId,
          command.idempotencyKey,
          command.correlationId,
        ].map(normalizeUuid);
        const expectedJobId =
          command.expectedEvaluationJobId === null
            ? null
            : normalizeUuid(command.expectedEvaluationJobId);
        if (
          identifiers.some((value) => value === null) ||
          (command.expectedEvaluationJobId !== null && expectedJobId === null)
        ) {
          return Object.freeze({
            outcome: "invalid_request" as const,
            runId: null,
            jobId: null,
            wasReplayed: false,
            outboxEventId: null,
          });
        }
        const rows = await execute`
          select outcome, run_id as "runId", job_id as "jobId",
            was_replayed as "wasReplayed", outbox_event_id as "outboxEventId"
          from private.request_sourcing_run_rescore(
            ${identifiers[0]}::pg_catalog.uuid,
            ${identifiers[1]}::pg_catalog.uuid,
            ${identifiers[2]}::pg_catalog.uuid,
            ${identifiers[3]}::pg_catalog.uuid,
            ${expectedJobId}::pg_catalog.uuid,
            ${identifiers[4]}::pg_catalog.uuid,
            ${identifiers[5]}::pg_catalog.uuid)
        `;
        return mapRescore(rows);
      } catch {
        throw createError();
      }
    },
    async requestSourcingRun(command: RequestSourcingRunCommand) {
      try {
        const identifiers = [
          command.actorMemberId,
          command.actorAuthUserId,
          command.roleId,
          command.versionId,
          command.correlationId,
          command.strategyId,
        ].map(normalizeUuid);
        const parentRunId =
          command.parentRunId === null || command.parentRunId === undefined
            ? null
            : normalizeUuid(command.parentRunId);
        if (
          identifiers.some((value) => value === null) ||
          command.idempotencyKey.trim() === "" ||
          command.idempotencyKey.length > 200 ||
          (command.parentRunId !== null &&
            command.parentRunId !== undefined &&
            parentRunId === null) ||
          !sourcingRunPoolAsOfDatePattern.test(command.poolAsOfDateUtc)
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const requestedMatchCount = command.requestedMatchCount ?? null;
        const creditCapMilli = command.creditCapMilli ?? null;
        const source = command.source ?? "crust_search";
        const costCapMicroUsd = command.costCapMicroUsd ?? null;
        const queryVariantCap = command.queryVariantCap ?? null;
        const rows = await execute`
          select outcome, run_id as "runId", job_id as "jobId",
            run_number as "runNumber", role_id as "roleId",
            company_id as "companyId", was_replayed as "wasReplayed",
            outbox_event_id as "outboxEventId",
            blocking_strategy_id as "blockingStrategyId"
          from private.request_sourcing_run_with_compensation(
            ${identifiers[0]}::pg_catalog.uuid,
            ${identifiers[1]}::pg_catalog.uuid,
            ${identifiers[2]}::pg_catalog.uuid,
            ${identifiers[3]}::pg_catalog.uuid,
            ${command.versionLockVersion}::pg_catalog.int8,
            ${command.batchSize}::pg_catalog.int4,
            ${
              command.providerQuery === null ||
              command.providerQuery === undefined
                ? null
                : JSON.stringify(command.providerQuery)
            }::pg_catalog.jsonb,
            ${command.idempotencyKey}::pg_catalog.text,
            ${identifiers[4]}::pg_catalog.uuid,
            ${requestedMatchCount}::pg_catalog.int4,
            ${creditCapMilli}::pg_catalog.int8,
            ${parentRunId}::pg_catalog.uuid,
            ${command.poolAsOfDateUtc}::pg_catalog.date,
            ${identifiers[5]}::pg_catalog.uuid,
            ${source}::pg_catalog.text,
            ${costCapMicroUsd}::pg_catalog.int8,
            ${queryVariantCap}::pg_catalog.int4,
            ${command.compensationPolicy == null ? null : JSON.stringify(command.compensationPolicy)}::pg_catalog.jsonb
          )
        `;
        return mapRequest(rows);
      } catch {
        throw createError();
      }
    },
    async findRequestedSourcingRun(command: FindRequestedSourcingRunCommand) {
      try {
        const identifiers = [
          command.actorMemberId,
          command.actorAuthUserId,
          command.roleId,
          command.strategyId,
        ].map(normalizeUuid);
        if (
          identifiers.some((value) => value === null) ||
          command.idempotencyKey.trim() === "" ||
          command.idempotencyKey.length > 200
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`
          select outcome, run_id as "runId", job_id as "jobId",
            run_number as "runNumber", role_id as "roleId",
            company_id as "companyId"
          from private.find_requested_sourcing_run(
            ${identifiers[0]}::pg_catalog.uuid,
            ${identifiers[1]}::pg_catalog.uuid,
            ${identifiers[2]}::pg_catalog.uuid,
            ${identifiers[3]}::pg_catalog.uuid,
            ${command.idempotencyKey}::pg_catalog.text
          )
        `;
        return mapFind(rows);
      } catch {
        throw createError();
      }
    },
    async claimSourcingRun(jobId: string) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        if (canonicalJobId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, job_id as "jobId", run_id as "runId",
            role_id as "roleId", company_id as "companyId",
            requested_batch_size as "requestedBatchSize",
            spec_json as "specJson", claim_token as "claimToken",
            lease_expires_at as "leaseExpiresAt"
          from private.claim_sourcing_run(${canonicalJobId}::pg_catalog.uuid)
        `;
        return mapClaim(rows);
      } catch {
        throw createError();
      }
    },
    async persistSourcingRunChunk(command: {
      claimToken: string;
      jobId: string;
      rows: readonly SourcingRunScoredRow[];
    }) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const claimToken = normalizeUuid(command.claimToken);
        if (
          jobId === null ||
          claimToken === null ||
          command.rows.length === 0 ||
          command.rows.length > 100
        ) {
          return Object.freeze({
            identityConflictCount: 0,
            outcome: "stale" as const,
            persistedCount: 0,
            runDuplicateCount: 0,
          });
        }
        const rows = await execute`
          select outcome, persisted_count as "persistedCount",
            identity_conflict_count as "identityConflictCount",
            run_duplicate_count as "runDuplicateCount"
          from private.persist_sourcing_run_chunk(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${serializeRows(command.rows)}::pg_catalog.jsonb
          )
        `;
        return mapChunk(rows);
      } catch {
        throw createError();
      }
    },
    async completeSourcingRun(command: {
      claimToken: string;
      creditsUsedMilli: number | null;
      jobId: string;
      quarantinedCount: number;
      returnedCount: number;
      stopReason?: SourcingScanStopReason | null;
    }) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const claimToken = normalizeUuid(command.claimToken);
        if (
          jobId === null ||
          claimToken === null ||
          !Number.isSafeInteger(command.returnedCount) ||
          command.returnedCount < 0 ||
          !Number.isSafeInteger(command.quarantinedCount) ||
          command.quarantinedCount < 0
        ) {
          return Object.freeze({
            netNewCount: null,
            outcome: "stale" as const,
            runId: null,
          });
        }
        const stopReason = command.stopReason ?? null;
        const rows =
          stopReason === null
            ? await execute`
                select outcome, run_id as "runId", net_new_count as "netNewCount"
                from private.complete_sourcing_run(
                  ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
                  ${command.returnedCount}::pg_catalog.int4,
                  ${command.quarantinedCount}::pg_catalog.int4,
                  ${command.creditsUsedMilli}::pg_catalog.int8
                )
              `
            : await execute`
                select outcome, run_id as "runId", net_new_count as "netNewCount"
                from private.complete_sourcing_run(
                  ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
                  ${command.returnedCount}::pg_catalog.int4,
                  ${command.quarantinedCount}::pg_catalog.int4,
                  ${command.creditsUsedMilli}::pg_catalog.int8,
                  ${stopReason}::pg_catalog.text
                )
              `;
        return mapComplete(rows);
      } catch {
        throw createError();
      }
    },
    async failSourcingRun(command: {
      claimToken: string;
      creditsUsedMilli: number | null;
      errorCode: SourcingRunFailFunctionCode;
      jobId: string;
    }) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const claimToken = normalizeUuid(command.claimToken);
        if (jobId === null || claimToken === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome from private.fail_sourcing_run(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${command.errorCode}::pg_catalog.text,
            ${command.creditsUsedMilli}::pg_catalog.int8
          )
        `;
        return Object.freeze({
          outcome: mapOutcomeOnly(rows, [
            "failed",
            "lease_expired",
            "not_found",
            "replayed",
            "stale",
          ]),
        });
      } catch {
        throw createError();
      }
    },
    async deadLetterSourcingRun(jobId: string) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        if (canonicalJobId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, lease_expires_at as "leaseExpiresAt"
          from private.dead_letter_sourcing_run(${canonicalJobId}::pg_catalog.uuid)
        `;
        const parsed = exactRows(rows, ["leaseExpiresAt", "outcome"]);
        if (parsed === null || parsed.length !== 1) {
          throw new Error("Invalid sourcing run dead-letter result.");
        }
        const row = parsed[0]!;
        if (row.outcome === "busy") {
          const leaseExpiresAt = readTimestamp(row.leaseExpiresAt);
          if (!(leaseExpiresAt instanceof Date)) {
            throw new Error("Invalid sourcing run dead-letter result.");
          }
          return Object.freeze({
            outcome: "busy" as const,
            retryAt: leaseExpiresAt.toISOString(),
          });
        }
        if (
          row.outcome !== "dead_lettered" &&
          row.outcome !== "not_found" &&
          row.outcome !== "replayed"
        ) {
          throw new Error("Invalid sourcing run dead-letter result.");
        }
        return Object.freeze({ outcome: row.outcome });
      } catch {
        throw createError();
      }
    },
    async loadSourcingRunResultsPage(command: SourcingRunResultsPageCommand) {
      try {
        const identifiers = [
          command.actorMemberId,
          command.actorAuthUserId,
          command.roleId,
          command.strategyId,
          ...(typeof command.runId === "string" ? [command.runId] : []),
        ].map(normalizeUuid);
        if (
          identifiers.some((value) => value === null) ||
          !Number.isSafeInteger(command.page) ||
          command.page < 1 ||
          command.page > 2_147_483_647 ||
          (command.pageSize !== 25 &&
            command.pageSize !== 50 &&
            command.pageSize !== 100) ||
          !["all", "1", "2", "3", "not_fully_scored"].includes(command.tier) ||
          !["all", "80_plus", "50_to_80", "below_50"].includes(command.score) ||
          !["all", "match", "near_miss"].includes(command.band ?? "all") ||
          ((command.band ?? "all") !== "all" && command.tier !== "all") ||
          ![
            "all",
            "undecided",
            "approved",
            "rejected",
            "previously_seen",
            "decided",
            "above_budget",
          ].includes(command.review ?? "all") ||
          (command.company !== null && !validCompanyToken(command.company))
        ) {
          return Object.freeze({ outcome: "role_not_found" as const });
        }
        const rows = await execute`
          select outcome, run_json as "runJson", rows_json as "rowsJson",
            pagination_json as "paginationJson",
            company_options_json as "companyOptionsJson"
          from private.load_sourcing_run_results_filtered_page(
            ${identifiers[0]}::pg_catalog.uuid,
            ${identifiers[1]}::pg_catalog.uuid,
            ${identifiers[2]}::pg_catalog.uuid,
            ${identifiers[4] ?? null}::pg_catalog.uuid,
            ${command.page}::pg_catalog.int4,
            ${command.pageSize}::pg_catalog.int4,
            ${command.company}::pg_catalog.text,
            ${command.tier}::pg_catalog.text,
            ${command.score}::pg_catalog.text,
            ${command.band ?? "all"}::pg_catalog.text,
            ${identifiers[3]}::pg_catalog.uuid,
            ${command.review ?? "all"}::pg_catalog.text
          )`;
        const page = mapResultsPage(
          rows,
          command.pageSize,
          identifiers[4] ?? null,
        );
        if (page.outcome !== "loaded") return page;
        // The run summary's source and requester come from their own read, so
        // the results door keeps the shape an older web build decodes.
        const sources = await readSourcingRunSources(execute, {
          actorAuthUserId: command.actorAuthUserId,
          actorMemberId: command.actorMemberId,
          roleId: command.roleId,
          runIds: [page.run.id],
        });
        const known = sources.get(page.run.id.toLowerCase());
        return known === undefined
          ? page
          : Object.freeze({
              ...page,
              run: Object.freeze({ ...page.run, ...known }),
            });
      } catch {
        throw createError();
      }
    },
    async claimSourcingScanPage(jobId: string, pageOrdinal: number) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        if (
          canonicalJobId === null ||
          !Number.isSafeInteger(pageOrdinal) ||
          pageOrdinal <= 0
        ) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, job_id as "jobId", run_id as "runId",
            role_id as "roleId", company_id as "companyId",
            page_id as "pageId", page_ordinal as "pageOrdinal",
            page_size as "pageSize", cursor_in as "cursorIn",
            spec_json as "specJson", claim_token as "claimToken",
            lease_expires_at as "leaseExpiresAt", stop_reason as "stopReason",
            next_eligible_at as "nextEligibleAt",
            pool_as_of_date::pg_catalog.text as "poolAsOfDate",
            remaining_credit_milli as "remainingCreditMilli",
            remaining_cost_micro_usd as "remainingCostMicroUsd",
            variant_index as "variantIndex", query_variant as "queryVariant"
          from private.claim_sourcing_run_page_v2(
            ${canonicalJobId}::pg_catalog.uuid,
            ${pageOrdinal}::pg_catalog.int4
          )
        `;
        return mapScanClaim(rows);
      } catch {
        throw createError();
      }
    },
    async markSourcingScanPageDispatched(command: {
      claimToken: string;
      jobId: string;
      pageId: string;
    }) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const claimToken = normalizeUuid(command.claimToken);
        const pageId = normalizeUuid(command.pageId);
        if (jobId === null || claimToken === null || pageId === null) {
          return Object.freeze({ outcome: "stale" as const });
        }
        const rows = await execute`
          select outcome from private.mark_sourcing_run_page_dispatched(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${pageId}::pg_catalog.uuid
          )
        `;
        return Object.freeze({
          outcome: mapOutcomeOnly(rows, [
            "dispatched",
            "lease_expired",
            "replayed",
            "stale",
          ]),
        }) satisfies MarkSourcingScanPageDispatchedPortResult;
      } catch {
        throw createError();
      }
    },
    async settleSourcingScanPage(command: SettleSourcingScanPageCommand) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const claimToken = normalizeUuid(command.claimToken);
        const pageId = normalizeUuid(command.pageId);
        if (jobId === null || claimToken === null || pageId === null) {
          return Object.freeze({
            hiddenCount: null,
            matchCount: null,
            nearMissCount: null,
            outcome: "stale" as const,
            scannedCount: null,
          });
        }
        const rows = await execute`
          select outcome, scanned_count as "scannedCount",
            match_count as "matchCount", near_miss_count as "nearMissCount",
            hidden_count as "hiddenCount"
          from private.settle_sourcing_run_page(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${pageId}::pg_catalog.uuid, ${command.outcome}::pg_catalog.text,
            ${command.returnedCount}::pg_catalog.int4,
            ${command.creditsUsedMilli}::pg_catalog.int8,
            ${command.cursorOut}::pg_catalog.text,
            ${command.cursorState}::pg_catalog.text,
            ${command.poolTotalCount}::pg_catalog.int4,
            ${command.failureCode}::pg_catalog.text,
            ${
              command.requirementPassCounts === null
                ? null
                : JSON.stringify(command.requirementPassCounts)
            }::pg_catalog.jsonb
          )
        `;
        return mapSettleScanPage(rows);
      } catch {
        throw createError();
      }
    },
    async deadLetterSourcingScan(
      jobId: string,
      failureCode: SourcingRunFailureCode = "workflow_retries_exhausted",
    ) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        if (canonicalJobId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, lease_expires_at as "leaseExpiresAt"
          from private.dead_letter_sourcing_scan(
            ${canonicalJobId}::pg_catalog.uuid, ${failureCode}::pg_catalog.text
          )
        `;
        const parsed = exactRows(rows, ["leaseExpiresAt", "outcome"]);
        if (parsed === null || parsed.length !== 1) {
          throw new Error("Invalid sourcing scan dead-letter result.");
        }
        const row = parsed[0]!;
        if (row.outcome === "busy") {
          const leaseExpiresAt = readTimestamp(row.leaseExpiresAt);
          if (!(leaseExpiresAt instanceof Date)) {
            throw new Error("Invalid sourcing scan dead-letter result.");
          }
          return Object.freeze({
            outcome: "busy" as const,
            retryAt: leaseExpiresAt.toISOString(),
          });
        }
        if (
          row.outcome !== "dead_lettered" &&
          row.outcome !== "not_found" &&
          row.outcome !== "replayed"
        ) {
          throw new Error("Invalid sourcing scan dead-letter result.");
        }
        return Object.freeze({ outcome: row.outcome });
      } catch {
        throw createError();
      }
    },
    async claimSourcingChecklistRescore(jobId: string) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        if (canonicalJobId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, claim_token as "claimToken", run_id as "runId",
            parent_run_id as "parentRunId", role_id as "roleId",
            company_id as "companyId", spec_json as "specJson",
            batch_count as "batchCount", pool_as_of_date::pg_catalog.text as "poolAsOfDate"
          from private.claim_sourcing_rescore(${canonicalJobId}::pg_catalog.uuid)
        `;
        return mapChecklistRescoreClaim(rows);
      } catch {
        throw createError();
      }
    },
    async loadSourcingChecklistRescoreBatch(command: {
      batchIndex: number;
      claimToken: string;
      jobId: string;
    }) {
      const jobId = normalizeUuid(command.jobId);
      const claimToken = normalizeUuid(command.claimToken);
      if (
        jobId === null ||
        claimToken === null ||
        !Number.isInteger(command.batchIndex) ||
        command.batchIndex < 0
      ) {
        throw createError();
      }
      try {
        const rows = await execute`
          select sourcing_run_result_id as "sourcingRunResultId",
            person_id as "personId",
            profile_snapshot_id as "profileSnapshotId",
            provider_rank as "providerRank", profile_json as "profileJson",
            redacted
          from private.load_sourcing_rescore_batch(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${command.batchIndex}::pg_catalog.int4
          )
        `;
        return mapChecklistRescoreBatchRows(rows);
      } catch {
        throw createError();
      }
    },
    async persistSourcingChecklistRescoreChunk(command: {
      batchIndex: number;
      claimToken: string;
      jobId: string;
      requirementPassCounts: readonly Readonly<{
        id: string;
        passedCount: number;
      }>[];
      rows: readonly Readonly<{
        band: string | null;
        checklistEvidence: SourcingChecklistEvidence | null;
        matchScore: number | null;
        signalScores: SourcingSignalScores | null;
        sourcingRunResultId: string;
      }>[];
    }) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const claimToken = normalizeUuid(command.claimToken);
        if (
          jobId === null ||
          claimToken === null ||
          !Number.isInteger(command.batchIndex) ||
          command.batchIndex < 0 ||
          command.rows.length === 0 ||
          command.rows.length > 100
        ) {
          return Object.freeze({
            notRecheckedCount: null,
            outcome: "stale" as const,
            persistedCount: null,
          });
        }
        const rows = await execute`
          select outcome, persisted_count as "persistedCount",
            not_rechecked_count as "notRecheckedCount"
          from private.persist_sourcing_rescore_chunk(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${command.batchIndex}::pg_catalog.int4,
            ${JSON.stringify(command.rows)}::pg_catalog.jsonb,
            ${JSON.stringify(command.requirementPassCounts)}::pg_catalog.jsonb
          )
        `;
        return mapChecklistRescoreChunk(rows);
      } catch {
        throw createError();
      }
    },
    async completeSourcingChecklistRescore(command: {
      claimToken: string;
      jobId: string;
    }) {
      try {
        const jobId = normalizeUuid(command.jobId);
        const claimToken = normalizeUuid(command.claimToken);
        if (jobId === null || claimToken === null) {
          return Object.freeze({
            hiddenCount: null,
            matchCount: null,
            nearMissCount: null,
            notRecheckedCount: null,
            outcome: "stale" as const,
            runId: null,
          });
        }
        const rows = await execute`
          select outcome, run_id as "runId", match_count as "matchCount",
            near_miss_count as "nearMissCount", hidden_count as "hiddenCount",
            not_rechecked_count as "notRecheckedCount"
          from private.complete_sourcing_rescore(
            ${jobId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid
          )
        `;
        return mapChecklistRescoreComplete(rows);
      } catch {
        throw createError();
      }
    },
    async deadLetterSourcingChecklistRescore(
      jobId: string,
      failureCode: SourcingRunFailureCode = "workflow_retries_exhausted",
    ) {
      try {
        const canonicalJobId = normalizeUuid(jobId);
        if (canonicalJobId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, lease_expires_at as "leaseExpiresAt"
          from private.dead_letter_sourcing_rescore(
            ${canonicalJobId}::pg_catalog.uuid, ${failureCode}::pg_catalog.text
          )
        `;
        const parsed = exactRows(rows, ["leaseExpiresAt", "outcome"]);
        if (parsed === null || parsed.length !== 1) {
          throw new Error(
            "Invalid sourcing checklist rescore dead-letter result.",
          );
        }
        const row = parsed[0]!;
        if (row.outcome === "busy") {
          const leaseExpiresAt = readTimestamp(row.leaseExpiresAt);
          if (!(leaseExpiresAt instanceof Date)) {
            throw new Error(
              "Invalid sourcing checklist rescore dead-letter result.",
            );
          }
          return Object.freeze({
            outcome: "busy" as const,
            retryAt: leaseExpiresAt.toISOString(),
          });
        }
        if (
          row.outcome !== "dead_lettered" &&
          row.outcome !== "not_found" &&
          row.outcome !== "replayed"
        ) {
          throw new Error(
            "Invalid sourcing checklist rescore dead-letter result.",
          );
        }
        return Object.freeze({ outcome: row.outcome });
      } catch {
        throw createError();
      }
    },
  });
}
