import {
  strategyReadinessDtoSchema,
  type StrategyNotReadyReason,
  type StrategyReadinessDto,
} from "@provena/contracts";

export type ApprovedStrategyForSourcing = Omit<
  Extract<StrategyReadinessDto, Readonly<{ outcome: "ready" }>>,
  "outcome"
>;

export type LoadApprovedStrategyForSourcingQuery = Readonly<{
  roleId: string;
}>;

export interface ApprovedStrategyForSourcingStore {
  readonly loadApprovedForSourcing: (
    query: LoadApprovedStrategyForSourcingQuery,
  ) => Promise<StrategyReadinessDto>;
}

export type LoadApprovedStrategyForSourcingResult =
  | Readonly<{
      ok: true;
      outcome: "not_ready";
      reason: StrategyNotReadyReason;
    }>
  | Readonly<{
      ok: true;
      outcome: "ready";
      strategy: ApprovedStrategyForSourcing;
    }>
  | Readonly<{
      error: Readonly<{
        code:
          | "strategy_readiness_invalid_projection"
          | "strategy_readiness_invalid_request";
        kind: "unavailable" | "validation";
      }>;
      ok: false;
    }>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function approvedStrategyFrom(
  value: Extract<StrategyReadinessDto, Readonly<{ outcome: "ready" }>>,
): ApprovedStrategyForSourcing {
  return Object.freeze({
    approvalId: value.approvalId,
    approvedAt: value.approvedAt,
    companyBrainVersionId: value.companyBrainVersionId,
    companyId: value.companyId,
    content: value.content,
    contentChecksum: value.contentChecksum,
    criteriaSchemaVersion: value.criteriaSchemaVersion,
    filtersSchemaVersion: value.filtersSchemaVersion,
    grounding: value.grounding,
    groundingChecksum: value.groundingChecksum,
    mappingContractId: value.mappingContractId,
    roleBrainVersionId: value.roleBrainVersionId,
    roleId: value.roleId,
    strategyId: value.strategyId,
    strategyRootLockVersion: value.strategyRootLockVersion,
    strategyVersionId: value.strategyVersionId,
  });
}

/**
 * Load the content-free failure or exact immutable A5 handoff snapshot.
 * Future A5 must still repeat the protected locking predicate when it starts.
 */
export async function loadApprovedStrategyForSourcing(
  store: ApprovedStrategyForSourcingStore,
  query: LoadApprovedStrategyForSourcingQuery,
): Promise<LoadApprovedStrategyForSourcingResult> {
  if (!canonicalUuidPattern.test(query.roleId)) {
    return Object.freeze({
      error: Object.freeze({
        code: "strategy_readiness_invalid_request" as const,
        kind: "validation" as const,
      }),
      ok: false,
    });
  }
  const parsed = strategyReadinessDtoSchema.safeParse(
    await store.loadApprovedForSourcing(query),
  );
  if (!parsed.success) {
    return Object.freeze({
      error: Object.freeze({
        code: "strategy_readiness_invalid_projection" as const,
        kind: "unavailable" as const,
      }),
      ok: false,
    });
  }
  if (parsed.data.outcome !== "ready") {
    return Object.freeze({
      ok: true,
      outcome: "not_ready" as const,
      reason: parsed.data.outcome,
    });
  }
  return Object.freeze({
    ok: true,
    outcome: "ready" as const,
    strategy: approvedStrategyFrom(parsed.data),
  });
}
