import {
  parseStrategyCrustdataContractPair,
  strategyCrustdataMappingContractId,
  strategyCrustdataMappingContractIdV2,
  strategyCrustdataMappingContractIdV3,
  type StrategyContentV1,
  type StrategyContentV2,
  type StrategyContentV3,
} from "@provena/contracts";
import {
  canonicalStrategyJson,
  normalizeStrategyContentV1,
  normalizeStrategyContentV2,
  normalizeStrategyReason,
  upgradeStrategyContentV2ToV3,
  type StrategyBlockDiffV1,
} from "@provena/domain";

import { compileAndValidateStrategyAfterState } from "./strategy-execution.ts";

export const strategyCompatibilityProposalSchemaVersion = 1 as const;

export type StrategyCompatibilityWarning = Readonly<{
  code: "current_role_description_correlation_changed";
  filterIds: readonly string[];
}>;

export type StrategyCompatibilityBlocker = Readonly<{
  code:
    | "invalid_legacy_content"
    | "manual_correlation_repair_required"
    | "unsupported_legacy_contract";
  path: string | null;
}>;

export type PlanStrategyCompatibilityReviewCommand = Readonly<{
  asOfDateUtc: string;
  baseContent: unknown;
  baseContentChecksum: string;
  baseFiltersSchemaVersion: number;
  baseMappingContractId: string;
  baseStrategyVersionId: string;
}>;

export type PlanStrategyCompatibilityReviewResult =
  | Readonly<{
      blockers: readonly StrategyCompatibilityBlocker[];
      outcome: "manual_repair_required";
    }>
  | Readonly<{
      afterState: StrategyContentV3;
      diffs: readonly StrategyBlockDiffV1[];
      outcome: "proposed";
      proposalChecksum: string;
      warnings: readonly StrategyCompatibilityWarning[];
    }>;

type MutableNode = Record<string, unknown>;

function isRecord(value: unknown): value is MutableNode {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function currentEmploymentLeaf(node: MutableNode): boolean {
  return (
    typeof node.field === "string" &&
    [
      "current_company_domain",
      "current_company_headcount",
      "current_company_industry",
      "current_company_name",
      "current_company_type",
      "current_role_description",
      "current_role_is_primary",
      "current_role_tenure",
      "current_title",
    ].includes(node.field)
  );
}

function collectIds(value: unknown, result = new Set<string>()): Set<string> {
  if (!isRecord(value)) return result;
  if (typeof value.id === "string") result.add(value.id);
  if (Array.isArray(value.children)) {
    value.children.forEach((child) => collectIds(child, result));
  }
  if (value.predicate !== undefined) collectIds(value.predicate, result);
  return result;
}

function nextCompatibilityId(ids: Set<string>, prefix: string): string {
  for (let ordinal = 1; ordinal <= 40; ordinal += 1) {
    const candidate = `compat_${prefix}_${ordinal}`;
    if (!ids.has(candidate)) {
      ids.add(candidate);
      return candidate;
    }
  }
  throw new TypeError("Compatibility identifier capacity reached");
}

type RepairResult = Readonly<{
  changedLeafIds: readonly string[];
  node: MutableNode;
}>;

function repairDocumentGroup(
  input: MutableNode,
  ids: Set<string>,
): RepairResult | null {
  if (
    (input.kind !== "all" && input.kind !== "any") ||
    !Array.isArray(input.children)
  ) {
    return null;
  }
  const repairedChildren: MutableNode[] = [];
  const changedLeafIds: string[] = [];
  for (const child of input.children) {
    if (!isRecord(child)) return null;
    if (child.kind === "all" || child.kind === "any") {
      const repaired = repairDocumentGroup(child, ids);
      if (repaired === null) return null;
      repairedChildren.push(repaired.node);
      changedLeafIds.push(...repaired.changedLeafIds);
    } else {
      repairedChildren.push(structuredClone(child));
    }
  }

  const looseCurrent = repairedChildren
    .map((child, index) => ({ child, index }))
    .filter(({ child }) => currentEmploymentLeaf(child));
  const looseDescriptions = looseCurrent.filter(
    ({ child }) => child.field === "current_role_description",
  );
  const correlatedCurrent = repairedChildren
    .map((child, index) => ({ child, index }))
    .filter(
      ({ child }) =>
        child.kind === "same_employment" && child.scope === "current",
    );

  if (looseDescriptions.length > 0 && input.kind === "any") return null;
  if (looseDescriptions.length > 0 && correlatedCurrent.length > 1) return null;

  if (
    looseDescriptions.length > 0 &&
    correlatedCurrent.length === 1 &&
    looseCurrent.length === looseDescriptions.length
  ) {
    const target = correlatedCurrent[0]!;
    const predicate = target.child.predicate;
    if (!isRecord(predicate) || predicate.kind !== "all") return null;
    const predicateChildren = predicate.children;
    if (!Array.isArray(predicateChildren)) return null;
    const merged = {
      ...target.child,
      predicate: {
        ...predicate,
        children: [
          ...predicateChildren.map((child) => structuredClone(child)),
          ...looseDescriptions.map(({ child }) => structuredClone(child)),
        ],
      },
    };
    const descriptionIndexes = new Set(
      looseDescriptions.map(({ index }) => index),
    );
    const children = repairedChildren
      .filter((_, index) => !descriptionIndexes.has(index))
      .map((child, index) =>
        index ===
        target.index -
          [...descriptionIndexes].filter((removed) => removed < target.index)
            .length
          ? merged
          : child,
      );
    return Object.freeze({
      changedLeafIds: Object.freeze([
        ...changedLeafIds,
        ...looseDescriptions.map(({ child }) => String(child.id)),
      ]),
      node: { ...input, children },
    });
  }

  if (looseDescriptions.length > 0 && looseCurrent.length >= 2) {
    const indexes = new Set(looseCurrent.map(({ index }) => index));
    const firstIndex = looseCurrent[0]!.index;
    const grouped = {
      id: nextCompatibilityId(ids, "current_job"),
      kind: "same_employment",
      predicate: {
        children: looseCurrent.map(({ child }) => structuredClone(child)),
        id: nextCompatibilityId(ids, "current_predicate"),
        kind: "all",
      },
      scope: "current",
    };
    const children: MutableNode[] = [];
    repairedChildren.forEach((child, index) => {
      if (index === firstIndex) children.push(grouped);
      if (!indexes.has(index)) children.push(child);
    });
    return Object.freeze({
      changedLeafIds: Object.freeze([
        ...changedLeafIds,
        ...looseCurrent.map(({ child }) => String(child.id)),
      ]),
      node: { ...input, children },
    });
  }

  return Object.freeze({
    changedLeafIds: Object.freeze(changedLeafIds),
    node: { ...input, children: repairedChildren },
  });
}

function compatibilityCandidate(base: StrategyContentV1): Readonly<{
  changedLeafIds: readonly string[];
  content: unknown;
}> | null {
  const filters = structuredClone(base.filters) as unknown as MutableNode;
  if (!isRecord(filters.root) || !Array.isArray(filters.hardConstraints)) {
    return null;
  }
  const ids = collectIds(filters.root);
  filters.hardConstraints.forEach((constraint) => collectIds(constraint, ids));
  const repairedRoot = repairDocumentGroup(filters.root, ids);
  if (repairedRoot === null) return null;

  // Cross-boundary or multi-leaf hard exclusions are not rewritten: preserving
  // which hard evidence applies to which employment needs a Member decision.
  const hardCurrent = filters.hardConstraints.filter(
    (constraint): constraint is MutableNode =>
      isRecord(constraint) && currentEmploymentLeaf(constraint),
  );
  if (
    hardCurrent.some(
      (constraint) => constraint.field === "current_role_description",
    ) &&
    (hardCurrent.length > 1 ||
      repairedRoot.changedLeafIds.length > 0 ||
      canonicalStrategyJson(repairedRoot.node).includes('"scope":"current"'))
  ) {
    return null;
  }

  return Object.freeze({
    changedLeafIds: repairedRoot.changedLeafIds,
    content: {
      criteria: structuredClone(base.criteria),
      filters: {
        hardConstraints: filters.hardConstraints,
        root: repairedRoot.node,
        schemaVersion: 2,
      },
    },
  });
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function manualRepair(
  code: StrategyCompatibilityBlocker["code"],
  path: string | null,
): PlanStrategyCompatibilityReviewResult {
  return Object.freeze({
    blockers: Object.freeze([Object.freeze({ code, path })]),
    outcome: "manual_repair_required" as const,
  });
}

type ExecutableV2 = Readonly<{
  changedLeafIds: readonly string[];
  content: StrategyContentV2;
  legacyFilters: unknown;
}>;

/** Repair V1 correlation exactly as the V1-to-V2 review always has. */
async function executableFromV1(
  command: PlanStrategyCompatibilityReviewCommand,
): Promise<ExecutableV2 | PlanStrategyCompatibilityReviewResult> {
  const legacy = normalizeStrategyContentV1(command.baseContent);
  if (!legacy.ok) {
    return manualRepair("invalid_legacy_content", legacy.error.path);
  }
  const existing = await compileAndValidateStrategyAfterState({
    asOfDateUtc: command.asOfDateUtc,
    content: legacy.value,
    filtersSchemaVersion: 1,
    mappingContractId: strategyCrustdataMappingContractId,
  });
  if (
    !existing.ok &&
    existing.error.code !== "strategy_requires_compatibility_review"
  ) {
    return manualRepair("invalid_legacy_content", existing.error.path);
  }
  const candidate = compatibilityCandidate(legacy.value);
  if (candidate === null) {
    return manualRepair(
      "manual_correlation_repair_required",
      existing.ok ? "content.filters" : existing.error.path,
    );
  }
  const normalized = normalizeStrategyContentV2(candidate.content);
  if (!normalized.ok) {
    return manualRepair(
      "manual_correlation_repair_required",
      normalized.error.path,
    );
  }
  return Object.freeze({
    changedLeafIds: candidate.changedLeafIds,
    content: normalized.value,
    legacyFilters: legacy.value.filters,
  });
}

/** A reviewed V2 Strategy already has V3 meaning; only its version advances. */
async function executableFromV2(
  command: PlanStrategyCompatibilityReviewCommand,
): Promise<ExecutableV2 | PlanStrategyCompatibilityReviewResult> {
  const current = normalizeStrategyContentV2(command.baseContent);
  if (!current.ok) {
    return manualRepair("invalid_legacy_content", current.error.path);
  }
  const existing = await compileAndValidateStrategyAfterState({
    asOfDateUtc: command.asOfDateUtc,
    content: current.value,
    filtersSchemaVersion: 2,
    mappingContractId: strategyCrustdataMappingContractIdV2,
  });
  if (!existing.ok) {
    return manualRepair("invalid_legacy_content", existing.error.path);
  }
  return Object.freeze({
    changedLeafIds: Object.freeze([]),
    content: current.value,
    legacyFilters: current.value.filters,
  });
}

/** Propose a complete, visible V3 successor without mutating legacy history. */
export async function planStrategyCompatibilityReview(
  command: PlanStrategyCompatibilityReviewCommand,
): Promise<PlanStrategyCompatibilityReviewResult> {
  const basePair = parseStrategyCrustdataContractPair({
    filtersSchemaVersion: command.baseFiltersSchemaVersion,
    mappingContractId: command.baseMappingContractId,
  });
  if (basePair === null || basePair.filtersSchemaVersion === 3) {
    return manualRepair("unsupported_legacy_contract", "baseMappingContractId");
  }
  const executable =
    basePair.filtersSchemaVersion === 1
      ? await executableFromV1(command)
      : await executableFromV2(command);
  if ("outcome" in executable) return executable;

  const upgraded = upgradeStrategyContentV2ToV3(executable.content);
  if (!upgraded.ok) {
    return manualRepair(
      "manual_correlation_repair_required",
      upgraded.error.path,
    );
  }
  const compiled = await compileAndValidateStrategyAfterState({
    asOfDateUtc: command.asOfDateUtc,
    content: upgraded.value,
    filtersSchemaVersion: 3,
    mappingContractId: strategyCrustdataMappingContractIdV3,
  });
  if (!compiled.ok) {
    return manualRepair(
      "manual_correlation_repair_required",
      compiled.error.path,
    );
  }
  const diffs = Object.freeze([
    Object.freeze({
      afterCanonicalJson: canonicalStrategyJson(upgraded.value.filters),
      beforeCanonicalJson: canonicalStrategyJson(executable.legacyFilters),
      block: "filters" as const,
    }),
  ]);
  const warnings = Object.freeze(
    executable.changedLeafIds.length === 0
      ? []
      : [
          Object.freeze({
            code: "current_role_description_correlation_changed" as const,
            filterIds: Object.freeze([...executable.changedLeafIds]),
          }),
        ],
  );
  const proposalChecksum = await sha256(
    canonicalStrategyJson({
      afterState: upgraded.value,
      baseContentChecksum: command.baseContentChecksum,
      baseStrategyVersionId: command.baseStrategyVersionId,
      proposalSchemaVersion: strategyCompatibilityProposalSchemaVersion,
      targetFiltersSchemaVersion: 3,
      targetMappingContractId: strategyCrustdataMappingContractIdV3,
      warnings,
    }),
  );
  return Object.freeze({
    afterState: upgraded.value,
    diffs,
    outcome: "proposed" as const,
    proposalChecksum,
    warnings,
  });
}

export type StrategyCompatibilityReviewActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type ConfirmStrategyCompatibilityReviewCommand =
  StrategyCompatibilityReviewActor &
    Readonly<{
      asOfDateUtc: string;
      correlationId: string;
      expectedContentChecksum: string;
      expectedCurrentVersionId: string;
      expectedFiltersSchemaVersion: number;
      expectedMappingContractId: string;
      expectedRootLockVersion: number;
      idempotencyKey: string;
      proposalChecksum: string;
      reason: string;
      roleId: string;
      warningAcknowledged: boolean;
    }>;

export type StrategyCompatibilityReviewBase = Readonly<{
  companyBrainVersionId: string;
  roleBrainVersionId: string;
  rootLockVersion: number;
  strategyId: string;
  strategyVersionId: string;
  contentChecksum: string;
}> &
  (
    | Readonly<{
        content: StrategyContentV1;
        filtersSchemaVersion: 1;
        mappingContractId: typeof strategyCrustdataMappingContractId;
      }>
    | Readonly<{
        content: StrategyContentV2;
        filtersSchemaVersion: 2;
        mappingContractId: typeof strategyCrustdataMappingContractIdV2;
      }>
  );

type CompatibilityFailure =
  | "forbidden"
  | "idempotency_conflict"
  | "inactive"
  | "invalid_content"
  | "invalid_reason"
  | "not_found"
  | "stale"
  | "unsupported_schema"
  | "upstream_stale";

export type LoadStrategyCompatibilityReviewBaseResult =
  | Readonly<{
      base: StrategyCompatibilityReviewBase;
      outcome: "loaded";
    }>
  | Readonly<{
      outcome: Extract<CompatibilityFailure, "forbidden" | "not_found">;
    }>;

export type PersistStrategyCompatibilityReviewCommand =
  StrategyCompatibilityReviewActor &
    Readonly<{
      afterState: StrategyContentV3;
      baseCompanyBrainVersionId: string;
      baseRoleBrainVersionId: string;
      correlationId: string;
      expectedContentChecksum: string;
      expectedCurrentVersionId: string;
      expectedRootLockVersion: number;
      idempotencyKey: string;
      proposalChecksum: string;
      reason: string;
      roleId: string;
      targetFiltersSchemaVersion: 3;
      targetMappingContractId: typeof strategyCrustdataMappingContractIdV3;
      warnings: readonly StrategyCompatibilityWarning[];
      warningAcknowledged: true;
    }> &
    (
      | Readonly<{
          expectedFiltersSchemaVersion: 1;
          expectedMappingContractId: typeof strategyCrustdataMappingContractId;
        }>
      | Readonly<{
          expectedFiltersSchemaVersion: 2;
          expectedMappingContractId: typeof strategyCrustdataMappingContractIdV2;
        }>
    );

export type PersistStrategyCompatibilityReviewResult =
  | Readonly<{
      contentChecksum: string;
      feedbackEventId: string;
      groundingChecksum: string;
      outcome: "created" | "replayed";
      replayed: boolean;
      strategyId: string;
      strategyRootLockVersion: number;
      strategyVersionId: string;
      strategyVersionNumber: number;
    }>
  | Readonly<{ outcome: "no_change"; replayed: boolean }>
  | Readonly<{ outcome: CompatibilityFailure }>;

export interface StrategyCompatibilityReviewStore {
  readonly confirmCompatibilityReview: (
    command: PersistStrategyCompatibilityReviewCommand,
  ) => Promise<PersistStrategyCompatibilityReviewResult>;
  readonly loadCompatibilityReviewBase: (
    command: StrategyCompatibilityReviewActor & Readonly<{ roleId: string }>,
  ) => Promise<LoadStrategyCompatibilityReviewBaseResult>;
}

export type ConfirmStrategyCompatibilityReviewResult =
  | Readonly<{
      ok: true;
      outcome: "created" | "no_change" | "replayed";
      version: Readonly<{
        contentChecksum: string | null;
        feedbackEventId: string | null;
        id: string | null;
        number: number | null;
        rootLockVersion: number | null;
      }>;
    }>
  | Readonly<{
      error: Readonly<{
        code:
          | "strategy_compatibility_conflict"
          | "strategy_compatibility_forbidden"
          | "strategy_compatibility_inactive"
          | "strategy_compatibility_invalid_request"
          | "strategy_compatibility_not_found"
          | "strategy_compatibility_repair_required"
          | "strategy_compatibility_unsupported"
          | "strategy_compatibility_upstream_stale"
          | "strategy_compatibility_warning_acknowledgement_required";
        kind:
          "conflict" | "forbidden" | "not_found" | "unavailable" | "validation";
      }>;
      ok: false;
    }>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const checksumPattern = /^[0-9a-f]{64}$/u;
const datePattern = /^\d{4}-\d{2}-\d{2}$/u;

function invalidCompatibilityRequest(): ConfirmStrategyCompatibilityReviewResult {
  return Object.freeze({
    error: Object.freeze({
      code: "strategy_compatibility_invalid_request" as const,
      kind: "validation" as const,
    }),
    ok: false as const,
  });
}

/** Reload and recompute the complete proposal before the transaction writes it. */
export async function confirmStrategyCompatibilityReview(
  store: StrategyCompatibilityReviewStore,
  command: ConfirmStrategyCompatibilityReviewCommand,
): Promise<ConfirmStrategyCompatibilityReviewResult> {
  if (
    !uuidPattern.test(command.actorAuthUserId) ||
    !uuidPattern.test(command.actorMemberId) ||
    !uuidPattern.test(command.correlationId) ||
    !uuidPattern.test(command.expectedCurrentVersionId) ||
    !uuidPattern.test(command.idempotencyKey) ||
    !uuidPattern.test(command.roleId) ||
    !checksumPattern.test(command.expectedContentChecksum) ||
    !checksumPattern.test(command.proposalChecksum) ||
    !datePattern.test(command.asOfDateUtc) ||
    !Number.isSafeInteger(command.expectedRootLockVersion) ||
    command.expectedRootLockVersion < 0
  ) {
    return invalidCompatibilityRequest();
  }
  const reason = normalizeStrategyReason(command.reason);
  if (reason === null) return invalidCompatibilityRequest();
  const loaded = await store.loadCompatibilityReviewBase({
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    roleId: command.roleId,
  });
  if (loaded.outcome !== "loaded") {
    return Object.freeze({
      error: Object.freeze({
        code:
          loaded.outcome === "forbidden"
            ? "strategy_compatibility_forbidden"
            : "strategy_compatibility_not_found",
        kind: loaded.outcome === "forbidden" ? "forbidden" : "not_found",
      }),
      ok: false,
    });
  }
  const { base } = loaded;
  if (
    base.strategyVersionId !== command.expectedCurrentVersionId ||
    base.contentChecksum !== command.expectedContentChecksum ||
    base.rootLockVersion !== command.expectedRootLockVersion ||
    base.filtersSchemaVersion !== command.expectedFiltersSchemaVersion ||
    base.mappingContractId !== command.expectedMappingContractId
  ) {
    return Object.freeze({
      error: Object.freeze({
        code: "strategy_compatibility_conflict" as const,
        kind: "conflict" as const,
      }),
      ok: false as const,
    });
  }
  const planned = await planStrategyCompatibilityReview({
    asOfDateUtc: command.asOfDateUtc,
    baseContent: base.content,
    baseContentChecksum: base.contentChecksum,
    baseFiltersSchemaVersion: base.filtersSchemaVersion,
    baseMappingContractId: base.mappingContractId,
    baseStrategyVersionId: base.strategyVersionId,
  });
  if (planned.outcome !== "proposed") {
    return Object.freeze({
      error: Object.freeze({
        code: "strategy_compatibility_repair_required" as const,
        kind: "validation" as const,
      }),
      ok: false as const,
    });
  }
  if (planned.proposalChecksum !== command.proposalChecksum) {
    return Object.freeze({
      error: Object.freeze({
        code: "strategy_compatibility_conflict" as const,
        kind: "conflict" as const,
      }),
      ok: false as const,
    });
  }
  if (planned.warnings.length > 0 && !command.warningAcknowledged) {
    return Object.freeze({
      error: Object.freeze({
        code: "strategy_compatibility_warning_acknowledgement_required" as const,
        kind: "validation" as const,
      }),
      ok: false as const,
    });
  }
  const persisted = await store.confirmCompatibilityReview({
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    afterState: planned.afterState,
    baseCompanyBrainVersionId: base.companyBrainVersionId,
    baseRoleBrainVersionId: base.roleBrainVersionId,
    correlationId: command.correlationId,
    expectedContentChecksum: base.contentChecksum,
    expectedCurrentVersionId: base.strategyVersionId,
    ...(base.filtersSchemaVersion === 1
      ? {
          expectedFiltersSchemaVersion: 1 as const,
          expectedMappingContractId: strategyCrustdataMappingContractId,
        }
      : {
          expectedFiltersSchemaVersion: 2 as const,
          expectedMappingContractId: strategyCrustdataMappingContractIdV2,
        }),
    expectedRootLockVersion: base.rootLockVersion,
    idempotencyKey: command.idempotencyKey,
    proposalChecksum: planned.proposalChecksum,
    reason,
    roleId: command.roleId,
    targetFiltersSchemaVersion: 3,
    targetMappingContractId: strategyCrustdataMappingContractIdV3,
    warnings: planned.warnings,
    warningAcknowledged: true,
  });
  if (persisted.outcome === "created" || persisted.outcome === "replayed") {
    return Object.freeze({
      ok: true as const,
      outcome: persisted.outcome,
      version: Object.freeze({
        contentChecksum: persisted.contentChecksum,
        feedbackEventId: persisted.feedbackEventId,
        id: persisted.strategyVersionId,
        number: persisted.strategyVersionNumber,
        rootLockVersion: persisted.strategyRootLockVersion,
      }),
    });
  }
  if (persisted.outcome === "no_change") {
    return Object.freeze({
      ok: true as const,
      outcome: "no_change" as const,
      version: Object.freeze({
        contentChecksum: null,
        feedbackEventId: null,
        id: null,
        number: null,
        rootLockVersion: null,
      }),
    });
  }
  const errors = {
    forbidden: ["strategy_compatibility_forbidden", "forbidden"],
    idempotency_conflict: ["strategy_compatibility_conflict", "conflict"],
    inactive: ["strategy_compatibility_inactive", "unavailable"],
    invalid_content: ["strategy_compatibility_repair_required", "validation"],
    invalid_reason: ["strategy_compatibility_invalid_request", "validation"],
    not_found: ["strategy_compatibility_not_found", "not_found"],
    stale: ["strategy_compatibility_conflict", "conflict"],
    unsupported_schema: ["strategy_compatibility_unsupported", "unavailable"],
    upstream_stale: ["strategy_compatibility_upstream_stale", "conflict"],
  } as const;
  const [code, kind] = errors[persisted.outcome];
  return Object.freeze({ error: Object.freeze({ code, kind }), ok: false });
}
