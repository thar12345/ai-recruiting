import {
  parseStrategyPoolProbeAdmission,
  type AdmitStrategyCandidatePoolProbeCommand,
  type AdvanceStrategyGenerationRefinementResult,
  type FailStrategyGenerationAfterRefusalsResult,
  type StrategyGenerationRefinementErrorCode,
  type StrategyGenerationValidationErrorCode,
  type LoadStrategyCandidatePoolEvidenceResult,
  type LoadStrategyGenerationCandidateResult,
  type RecordStrategyGenerationCandidateCommand,
  type RecordStrategyGenerationCandidateResult,
  type RecordStrategyGenerationRoutePoolsResult,
  type StrategyGenerationCandidateStatus,
  type StrategyGenerationRefinementState,
  type StrategyGenerationRefinementStore,
  type StrategyGenerationRoutePoolState,
  type SupersedeStrategyGenerationCandidatesResult,
} from "@provena/application";

import type { StrategyGenerationQueryExecutor } from "./strategy-generation-repository.ts";

export type StrategyGenerationRefinementRepository = Pick<
  StrategyGenerationRefinementStore,
  | "admitStrategyCandidatePoolProbe"
  | "advanceStrategyGenerationRefinement"
  | "failStrategyGenerationAfterRefusals"
  | "loadStrategyCandidatePoolEvidence"
  | "loadStrategyGenerationCandidate"
  | "loadStrategyGenerationRefinement"
  | "recordStrategyGenerationCandidate"
  | "recordStrategyGenerationRoutePools"
  | "supersedeStrategyGenerationCandidates"
>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const checksumPattern = /^[0-9a-f]{64}$/u;
const routeIdPattern = /^[a-z][a-z0-9_]{0,63}$/u;
const closedCodePattern = /^[a-z][a-z0-9_]{0,79}$/u;
const candidateStatuses: ReadonlySet<string> = new Set([
  "accepted",
  "failed",
  "invalid",
  "superseded",
  "valid",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const sorted = [...expected].sort();
  return (
    actual.length === sorted.length &&
    actual.every((key, index) => key === sorted[index])
  );
}

function uuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function count(value: unknown, maximum: number): number | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= maximum
    ? value
    : null;
}

function result(rows: unknown): Record<string, unknown> {
  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    !isRecord(rows[0]) ||
    !exactKeys(rows[0], ["result"]) ||
    !isRecord(rows[0].result)
  ) {
    throw new Error("Invalid Strategy refinement database result.");
  }
  return rows[0].result;
}

function invalid(): never {
  throw new Error("Invalid Strategy refinement database result.");
}

function requireUuid(value: string): string {
  const parsed = uuid(value);
  if (parsed === null) invalid();
  return parsed;
}

function closedOnly<Outcome extends string>(
  value: Record<string, unknown>,
  outcomes: readonly Outcome[],
): Readonly<{ outcome: Outcome }> {
  if (
    !exactKeys(value, ["outcome"]) ||
    !outcomes.includes(value.outcome as Outcome)
  ) {
    invalid();
  }
  return Object.freeze({ outcome: value.outcome as Outcome });
}

/** Worker-only refinement doors; the web runtime never receives these grants. */
export function createStrategyGenerationRefinementRepository(
  execute: StrategyGenerationQueryExecutor,
): StrategyGenerationRefinementRepository {
  return Object.freeze({
    async loadStrategyGenerationRefinement(command) {
      const value = result(
        await execute`select private.load_strategy_generation_refinement(
          ${requireUuid(command.jobId)}::uuid,
          ${requireUuid(command.claimToken)}::uuid) as result`,
      );
      if (value.outcome !== "current") {
        return closedOnly(value, ["claim_lost"] as const);
      }
      const aiRunId = value.aiRunId === null ? null : uuid(value.aiRunId);
      const candidateId =
        value.candidateId === null ? null : uuid(value.candidateId);
      if (
        !exactKeys(value, [
          "aiRunId",
          "aiRunStatus",
          "candidateId",
          "candidateStatus",
          "executionAttemptNumber",
          "iteration",
          "outcome",
          "refinementCycle",
        ]) ||
        (value.aiRunId !== null && aiRunId === null) ||
        (value.aiRunStatus !== null && typeof value.aiRunStatus !== "string") ||
        (value.candidateId !== null && candidateId === null) ||
        (value.candidateStatus !== null &&
          !candidateStatuses.has(String(value.candidateStatus))) ||
        (candidateId === null) !== (value.candidateStatus === null) ||
        count(value.executionAttemptNumber, 6) === null ||
        count(value.iteration, 2) === null ||
        count(value.refinementCycle, 6) === null
      ) {
        invalid();
      }
      return Object.freeze({
        aiRunId,
        aiRunStatus: value.aiRunStatus as string | null,
        candidateId,
        candidateStatus:
          value.candidateStatus as StrategyGenerationCandidateStatus | null,
        executionAttemptNumber: value.executionAttemptNumber as number,
        iteration: value.iteration as number,
        outcome: "current" as const,
        refinementCycle: value.refinementCycle as number,
      }) satisfies StrategyGenerationRefinementState;
    },

    async recordStrategyGenerationCandidate(
      command: RecordStrategyGenerationCandidateCommand,
    ) {
      const value = result(
        await execute`select private.record_strategy_generation_candidate(
          ${requireUuid(command.jobId)}::uuid,
          ${requireUuid(command.claimToken)}::uuid,
          ${requireUuid(command.aiRunId)}::uuid,
          ${command.iteration}::integer,
          ${command.status}::text,
          ${command.output === null ? null : JSON.stringify(command.output)}::jsonb,
          ${command.contentChecksum}::text,
          ${command.groundingChecksum}::text,
          ${command.inputTokenCount}::integer,
          ${command.outputTokenCount}::integer,
          ${command.usageMeasurementStatus}::text,
          ${command.providerResponseId}::text,
          ${command.errorCode}::text,
          ${command.validationErrorCode}::text) as result`,
      );
      if (value.outcome !== "recorded" && value.outcome !== "replayed") {
        return closedOnly(value, ["claim_lost", "invalid_input"] as const);
      }
      const candidateId = uuid(value.candidateId);
      if (
        !exactKeys(value, [
          "candidateId",
          "iteration",
          "outcome",
          "refinementCycle",
        ]) ||
        candidateId === null ||
        value.iteration !== command.iteration ||
        count(value.refinementCycle, 6) === null
      ) {
        invalid();
      }
      return Object.freeze({
        candidateId,
        iteration: command.iteration,
        outcome: value.outcome,
      }) satisfies RecordStrategyGenerationCandidateResult;
    },

    async advanceStrategyGenerationRefinement(command) {
      const value = result(
        await execute`select private.advance_strategy_generation_refinement(
          ${requireUuid(command.jobId)}::uuid,
          ${requireUuid(command.claimToken)}::uuid,
          ${requireUuid(command.correlationId)}::uuid) as result`,
      );
      if (value.outcome !== "advanced") {
        return closedOnly(value, [
          "claim_lost",
          "limit_reached",
          "not_valid",
          "stale",
        ] as const);
      }
      const aiRunId = uuid(value.aiRunId);
      if (
        !exactKeys(value, [
          "aiRunId",
          "executionAttemptNumber",
          "iteration",
          "outcome",
          "refinementCycle",
        ]) ||
        aiRunId === null ||
        count(value.executionAttemptNumber, 6) === null ||
        (value.executionAttemptNumber as number) < 2 ||
        count(value.iteration, 2) === null ||
        (value.iteration as number) < 1 ||
        count(value.refinementCycle, 6) === null
      ) {
        invalid();
      }
      return Object.freeze({
        aiRunId,
        executionAttemptNumber: value.executionAttemptNumber as number,
        iteration: value.iteration as number,
        outcome: "advanced" as const,
      }) satisfies AdvanceStrategyGenerationRefinementResult;
    },

    async loadStrategyGenerationCandidate(command) {
      const value = result(
        await execute`select private.load_strategy_generation_candidate(
          ${requireUuid(command.jobId)}::uuid,
          ${requireUuid(command.claimToken)}::uuid,
          ${requireUuid(command.candidateId)}::uuid) as result`,
      );
      if (value.outcome !== "loaded") {
        return closedOnly(value, ["claim_lost", "not_found"] as const);
      }
      const candidateId = uuid(value.candidateId);
      const aiRunId = uuid(value.aiRunId);
      const status = value.status;
      const hasOutput =
        status === "valid" || status === "superseded" || status === "accepted";
      if (
        !exactKeys(value, [
          "aiRunId",
          "candidateId",
          "contentChecksum",
          "groundingChecksum",
          "inputTokenCount",
          "iteration",
          "outcome",
          "output",
          "outputTokenCount",
          "providerResponseId",
          "routeCount",
          "status",
          "usageMeasurementStatus",
        ]) ||
        candidateId !== command.candidateId.toLowerCase() ||
        aiRunId === null ||
        typeof status !== "string" ||
        !candidateStatuses.has(status) ||
        count(value.iteration, 2) === null ||
        (hasOutput
          ? !isRecord(value.output) ||
            typeof value.contentChecksum !== "string" ||
            !checksumPattern.test(value.contentChecksum) ||
            typeof value.groundingChecksum !== "string" ||
            !checksumPattern.test(value.groundingChecksum) ||
            count(value.routeCount, 4) === null ||
            (value.routeCount as number) < 1
          : value.output !== null ||
            value.contentChecksum !== null ||
            value.groundingChecksum !== null ||
            value.routeCount !== null) ||
        count(value.inputTokenCount, 100_000_000) === null ||
        count(value.outputTokenCount, 100_000_000) === null ||
        (value.usageMeasurementStatus !== "reported" &&
          value.usageMeasurementStatus !== "unknown") ||
        (value.providerResponseId !== null &&
          (typeof value.providerResponseId !== "string" ||
            value.providerResponseId.trim() !== value.providerResponseId ||
            value.providerResponseId.length < 1 ||
            value.providerResponseId.length > 255))
      ) {
        invalid();
      }
      return Object.freeze({
        candidate: Object.freeze({
          aiRunId,
          candidateId,
          contentChecksum: value.contentChecksum as string | null,
          groundingChecksum: value.groundingChecksum as string | null,
          inputTokenCount: value.inputTokenCount as number,
          iteration: value.iteration as number,
          output: value.output,
          outputTokenCount: value.outputTokenCount as number,
          providerResponseId: value.providerResponseId as string | null,
          routeCount: value.routeCount as number | null,
          status: status as StrategyGenerationCandidateStatus,
          usageMeasurementStatus: value.usageMeasurementStatus as
            "reported" | "unknown",
        }),
        outcome: "loaded" as const,
      }) satisfies LoadStrategyGenerationCandidateResult;
    },

    async supersedeStrategyGenerationCandidates(command) {
      const value = result(
        await execute`select private.supersede_strategy_generation_candidates(
          ${requireUuid(command.jobId)}::uuid,
          ${requireUuid(command.claimToken)}::uuid,
          ${requireUuid(command.acceptedCandidateId)}::uuid) as result`,
      );
      if (value.outcome !== "superseded") {
        return closedOnly(value, ["claim_lost", "not_found"] as const);
      }
      if (
        !exactKeys(value, ["outcome", "supersededCount"]) ||
        count(value.supersededCount, 2) === null
      ) {
        invalid();
      }
      return Object.freeze({
        outcome: "superseded" as const,
        supersededCount: value.supersededCount as number,
      }) satisfies SupersedeStrategyGenerationCandidatesResult;
    },

    async admitStrategyCandidatePoolProbe(
      command: AdmitStrategyCandidatePoolProbeCommand,
    ) {
      if (command.routeId !== null && !routeIdPattern.test(command.routeId)) {
        invalid();
      }
      return parseStrategyPoolProbeAdmission(
        result(
          await execute`select private.admit_strategy_candidate_pool_probe(
            ${requireUuid(command.jobId)}::uuid,
            ${requireUuid(command.jobClaimToken)}::uuid,
            ${requireUuid(command.candidateId)}::uuid,
            ${command.routeId}::text,${command.asOfDateUtc}::text,
            ${command.compilerId}::text,${command.mappingContractId}::text,
            ${command.filterHash}::text,${command.requestHash}::text,
            ${requireUuid(command.claimToken)}::uuid,
            ${requireUuid(command.correlationId)}::uuid) as result`,
        ),
      );
    },

    async loadStrategyCandidatePoolEvidence(command) {
      if (
        command.routes.length < 1 ||
        command.routes.length > 4 ||
        command.routes.some(
          (route) =>
            !checksumPattern.test(route.requestHash) ||
            (route.routeId !== null && !routeIdPattern.test(route.routeId)),
        )
      ) {
        invalid();
      }
      const value = result(
        await execute`select private.load_strategy_candidate_pool_evidence(
          ${requireUuid(command.jobId)}::uuid,
          ${requireUuid(command.claimToken)}::uuid,
          ${requireUuid(command.candidateId)}::uuid,
          ${JSON.stringify(
            command.routes.map((route) => ({
              requestHash: route.requestHash,
              routeId: route.routeId,
            })),
          )}::jsonb) as result`,
      );
      if (value.outcome !== "loaded") {
        return closedOnly(value, ["claim_lost", "not_found"] as const);
      }
      if (
        !exactKeys(value, ["outcome", "routes"]) ||
        !Array.isArray(value.routes) ||
        value.routes.length !== command.routes.length
      ) {
        invalid();
      }
      const routes = (value.routes as unknown[]).map((route, index) => {
        if (
          !isRecord(route) ||
          !exactKeys(route, ["routeId", "totalCount"]) ||
          route.routeId !== command.routes[index]!.routeId ||
          (route.totalCount !== null &&
            count(route.totalCount, Number.MAX_SAFE_INTEGER) === null)
        ) {
          invalid();
        }
        return Object.freeze({
          routeId: route.routeId as string | null,
          totalCount: route.totalCount as number | null,
        });
      });
      return Object.freeze({
        outcome: "loaded" as const,
        routes: Object.freeze(routes),
      }) satisfies LoadStrategyCandidatePoolEvidenceResult;
    },

    async recordStrategyGenerationRoutePools(command) {
      if (
        command.routes.length < 1 ||
        command.routes.length > 4 ||
        command.routes.some(
          (route) =>
            !checksumPattern.test(route.requestHash) ||
            (route.routeId !== null && !routeIdPattern.test(route.routeId)),
        )
      ) {
        invalid();
      }
      const value = result(
        await execute`select private.record_strategy_generation_route_pools(
          ${requireUuid(command.jobId)}::uuid,
          ${requireUuid(command.claimToken)}::uuid,
          ${requireUuid(command.candidateId)}::uuid,
          ${JSON.stringify(
            command.routes.map((route) => ({
              requestHash: route.requestHash,
              routeId: route.routeId,
            })),
          )}::jsonb) as result`,
      );
      if (value.outcome !== "recorded") {
        return closedOnly(value, ["claim_lost", "not_found"] as const);
      }
      if (
        !exactKeys(value, ["outcome", "routes"]) ||
        !Array.isArray(value.routes) ||
        value.routes.length !== command.routes.length
      ) {
        invalid();
      }
      const routes = (value.routes as unknown[]).map((route, index) => {
        if (
          !isRecord(route) ||
          !exactKeys(route, ["poolState", "routeId", "totalCount"]) ||
          route.routeId !== command.routes[index]!.routeId ||
          !(
            (route.poolState === "measured" &&
              count(route.totalCount, Number.MAX_SAFE_INTEGER) !== null) ||
            (route.poolState === "unmeasured" && route.totalCount === null)
          )
        ) {
          invalid();
        }
        return Object.freeze({
          poolState: route.poolState as StrategyGenerationRoutePoolState,
          routeId: route.routeId as string | null,
          totalCount: route.totalCount as number | null,
        });
      });
      return Object.freeze({
        outcome: "recorded" as const,
        routes: Object.freeze(routes),
      }) satisfies RecordStrategyGenerationRoutePoolsResult;
    },

    async failStrategyGenerationAfterRefusals(command) {
      const value = result(
        await execute`select private.fail_strategy_generation_after_refusals(
          ${requireUuid(command.jobId)}::uuid,
          ${requireUuid(command.claimToken)}::uuid) as result`,
      );
      if (value.outcome !== "failed") {
        return closedOnly(value, ["claim_lost", "not_refused"] as const);
      }
      if (
        !exactKeys(value, ["errorCode", "outcome", "validationErrorCode"]) ||
        typeof value.errorCode !== "string" ||
        !closedCodePattern.test(value.errorCode) ||
        (value.validationErrorCode !== null &&
          (typeof value.validationErrorCode !== "string" ||
            !closedCodePattern.test(value.validationErrorCode)))
      ) {
        invalid();
      }
      return Object.freeze({
        errorCode: value.errorCode as StrategyGenerationRefinementErrorCode,
        outcome: "failed" as const,
        validationErrorCode: value.validationErrorCode as
          StrategyGenerationValidationErrorCode | null,
      }) satisfies FailStrategyGenerationAfterRefusalsResult;
    },
  });
}
