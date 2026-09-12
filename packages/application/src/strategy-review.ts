import {
  strategyDirectEditV1Schema,
  strategyDirectEditV2Schema,
  strategyDirectEditV3Schema,
  type StrategyCriteriaV1,
  type StrategyDirectEditV1,
  type StrategyDirectEditV2,
  type StrategyDirectEditV3,
  type StrategyFiltersV1,
  type StrategyFiltersV2,
  type StrategyFiltersV3,
} from "@provena/contracts";
import { normalizeStrategyReason } from "@provena/domain";

export type StrategyReviewActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

type ExactStrategyReviewBase = StrategyReviewActor &
  Readonly<{
    correlationId: string;
    expectedContentChecksum: string;
    expectedCurrentVersionId: string;
    expectedRootLockVersion: number;
    idempotencyKey: string;
    roleId: string;
  }>;

export type EditStrategyCommand = ExactStrategyReviewBase &
  Readonly<{
    edit: StrategyDirectEditV1 | StrategyDirectEditV2 | StrategyDirectEditV3;
    reason: string;
  }>;

export type PersistStrategyEditCommand = ExactStrategyReviewBase &
  Readonly<{
    changeKind: StrategyDirectEditV1["changeKind"];
    reason: string;
    replacementCriteria: StrategyCriteriaV1 | null;
    replacementFilters:
      StrategyFiltersV1 | StrategyFiltersV2 | StrategyFiltersV3 | null;
  }>;

export type EditStrategyPortResult =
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
  | Readonly<{
      outcome: "no_change";
      replayed: boolean;
    }>
  | Readonly<{
      outcome:
        | "forbidden"
        | "idempotency_conflict"
        | "inactive"
        | "invalid_content"
        | "invalid_reason"
        | "not_found"
        | "stale"
        | "unsupported_schema"
        | "upstream_stale";
    }>;

export type ApproveStrategyCommand = ExactStrategyReviewBase &
  Readonly<{
    reviewConfirmed: boolean;
  }>;

export type PersistStrategyApprovalCommand = ExactStrategyReviewBase;

export type ApproveStrategyPortResult =
  | Readonly<{
      approvalId: string;
      approvedAt: Date;
      outcome: "created" | "replayed";
      replayed: boolean;
      strategyId: string;
      strategyRootLockVersion: number;
      strategyVersionId: string;
      strategyVersionNumber: number;
    }>
  | Readonly<{
      outcome:
        | "forbidden"
        | "idempotency_conflict"
        | "inactive"
        | "not_found"
        | "stale"
        | "unsupported_schema"
        | "upstream_stale";
    }>;

export interface StrategyReviewCommandStore {
  readonly approve: (
    command: PersistStrategyApprovalCommand,
  ) => Promise<ApproveStrategyPortResult>;
  readonly edit: (
    command: PersistStrategyEditCommand,
  ) => Promise<EditStrategyPortResult>;
}

export type EditStrategyErrorCode =
  | "strategy_edit_conflict"
  | "strategy_edit_forbidden"
  | "strategy_edit_inactive"
  | "strategy_edit_invalid_content"
  | "strategy_edit_invalid_reason"
  | "strategy_edit_invalid_request"
  | "strategy_edit_not_found"
  | "strategy_edit_unsupported_schema"
  | "strategy_edit_upstream_stale";

export type EditStrategyResult =
  | Readonly<{
      noChange: Readonly<{ replayed: boolean }>;
      ok: true;
      outcome: "no_change";
    }>
  | Readonly<{
      ok: true;
      outcome: "created" | "replayed";
      version: Readonly<{
        contentChecksum: string;
        feedbackEventId: string;
        groundingChecksum: string;
        id: string;
        replayed: boolean;
        rootLockVersion: number;
        strategyId: string;
        versionNumber: number;
      }>;
    }>
  | Readonly<{
      error: Readonly<{
        code: EditStrategyErrorCode;
        kind:
          "conflict" | "forbidden" | "not_found" | "unavailable" | "validation";
      }>;
      ok: false;
    }>;

export type ApproveStrategyErrorCode =
  | "strategy_approval_conflict"
  | "strategy_approval_forbidden"
  | "strategy_approval_inactive"
  | "strategy_approval_invalid_request"
  | "strategy_approval_not_found"
  | "strategy_approval_unsupported_schema"
  | "strategy_approval_upstream_stale";

export type ApproveStrategyResult =
  | Readonly<{
      approval: Readonly<{
        approvedAt: Date;
        approvalId: string;
        replayed: boolean;
        rootLockVersion: number;
        strategyId: string;
        versionId: string;
        versionNumber: number;
      }>;
      ok: true;
      outcome: "created" | "replayed";
    }>
  | Readonly<{
      error: Readonly<{
        code: ApproveStrategyErrorCode;
        kind:
          "conflict" | "forbidden" | "not_found" | "unavailable" | "validation";
      }>;
      ok: false;
    }>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const checksumPattern = /^[0-9a-f]{64}$/u;

function validBase(command: ExactStrategyReviewBase): boolean {
  return (
    canonicalUuidPattern.test(command.actorAuthUserId) &&
    canonicalUuidPattern.test(command.actorMemberId) &&
    canonicalUuidPattern.test(command.correlationId) &&
    checksumPattern.test(command.expectedContentChecksum) &&
    canonicalUuidPattern.test(command.expectedCurrentVersionId) &&
    Number.isSafeInteger(command.expectedRootLockVersion) &&
    command.expectedRootLockVersion >= 0 &&
    canonicalUuidPattern.test(command.idempotencyKey) &&
    canonicalUuidPattern.test(command.roleId)
  );
}

const editErrors = Object.freeze({
  forbidden: Object.freeze({
    code: "strategy_edit_forbidden" as const,
    kind: "forbidden" as const,
  }),
  idempotency_conflict: Object.freeze({
    code: "strategy_edit_conflict" as const,
    kind: "conflict" as const,
  }),
  inactive: Object.freeze({
    code: "strategy_edit_inactive" as const,
    kind: "unavailable" as const,
  }),
  invalid_content: Object.freeze({
    code: "strategy_edit_invalid_content" as const,
    kind: "validation" as const,
  }),
  invalid_reason: Object.freeze({
    code: "strategy_edit_invalid_reason" as const,
    kind: "validation" as const,
  }),
  not_found: Object.freeze({
    code: "strategy_edit_not_found" as const,
    kind: "not_found" as const,
  }),
  stale: Object.freeze({
    code: "strategy_edit_conflict" as const,
    kind: "conflict" as const,
  }),
  unsupported_schema: Object.freeze({
    code: "strategy_edit_unsupported_schema" as const,
    kind: "unavailable" as const,
  }),
  upstream_stale: Object.freeze({
    code: "strategy_edit_upstream_stale" as const,
    kind: "conflict" as const,
  }),
});

const approvalErrors = Object.freeze({
  forbidden: Object.freeze({
    code: "strategy_approval_forbidden" as const,
    kind: "forbidden" as const,
  }),
  idempotency_conflict: Object.freeze({
    code: "strategy_approval_conflict" as const,
    kind: "conflict" as const,
  }),
  inactive: Object.freeze({
    code: "strategy_approval_inactive" as const,
    kind: "unavailable" as const,
  }),
  not_found: Object.freeze({
    code: "strategy_approval_not_found" as const,
    kind: "not_found" as const,
  }),
  stale: Object.freeze({
    code: "strategy_approval_conflict" as const,
    kind: "conflict" as const,
  }),
  unsupported_schema: Object.freeze({
    code: "strategy_approval_unsupported_schema" as const,
    kind: "unavailable" as const,
  }),
  upstream_stale: Object.freeze({
    code: "strategy_approval_upstream_stale" as const,
    kind: "conflict" as const,
  }),
});

function invalidEditRequest(): EditStrategyResult {
  return Object.freeze({
    error: Object.freeze({
      code: "strategy_edit_invalid_request" as const,
      kind: "validation" as const,
    }),
    ok: false as const,
  });
}

/** Apply one strict reasoned edit through the transaction-owning store. */
export async function editStrategy(
  store: StrategyReviewCommandStore,
  command: EditStrategyCommand,
): Promise<EditStrategyResult> {
  if (!validBase(command)) return invalidEditRequest();
  const filtersSchemaVersion =
    "filters" in command.edit ? command.edit.filters.schemaVersion : null;
  const edit =
    filtersSchemaVersion === 3
      ? strategyDirectEditV3Schema.safeParse(command.edit)
      : filtersSchemaVersion === 2
        ? strategyDirectEditV2Schema.safeParse(command.edit)
        : strategyDirectEditV1Schema.safeParse(command.edit);
  if (!edit.success) return invalidEditRequest();
  const reason = normalizeStrategyReason(command.reason);
  if (reason === null) {
    return Object.freeze({
      error: editErrors.invalid_reason,
      ok: false,
    });
  }
  const replacementFilters =
    edit.data.changeKind === "criteria" ? null : edit.data.filters;
  const replacementCriteria =
    edit.data.changeKind === "filters" ? null : edit.data.criteria;
  const result = await store.edit({
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    changeKind: edit.data.changeKind,
    correlationId: command.correlationId,
    expectedContentChecksum: command.expectedContentChecksum,
    expectedCurrentVersionId: command.expectedCurrentVersionId,
    expectedRootLockVersion: command.expectedRootLockVersion,
    idempotencyKey: command.idempotencyKey,
    reason,
    replacementCriteria,
    replacementFilters,
    roleId: command.roleId,
  });
  if (result.outcome === "no_change") {
    return Object.freeze({
      noChange: Object.freeze({ replayed: result.replayed }),
      ok: true,
      outcome: "no_change" as const,
    });
  }
  if (result.outcome === "created" || result.outcome === "replayed") {
    return Object.freeze({
      ok: true,
      outcome: result.outcome,
      version: Object.freeze({
        contentChecksum: result.contentChecksum,
        feedbackEventId: result.feedbackEventId,
        groundingChecksum: result.groundingChecksum,
        id: result.strategyVersionId,
        replayed: result.replayed,
        rootLockVersion: result.strategyRootLockVersion,
        strategyId: result.strategyId,
        versionNumber: result.strategyVersionNumber,
      }),
    });
  }
  return Object.freeze({ error: editErrors[result.outcome], ok: false });
}

/** Append approval only after the caller explicitly confirms this exact version. */
export async function approveStrategy(
  store: StrategyReviewCommandStore,
  command: ApproveStrategyCommand,
): Promise<ApproveStrategyResult> {
  if (!validBase(command) || command.reviewConfirmed !== true) {
    return Object.freeze({
      error: Object.freeze({
        code: "strategy_approval_invalid_request" as const,
        kind: "validation" as const,
      }),
      ok: false,
    });
  }
  const result = await store.approve({
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    correlationId: command.correlationId,
    expectedContentChecksum: command.expectedContentChecksum,
    expectedCurrentVersionId: command.expectedCurrentVersionId,
    expectedRootLockVersion: command.expectedRootLockVersion,
    idempotencyKey: command.idempotencyKey,
    roleId: command.roleId,
  });
  if (result.outcome === "created" || result.outcome === "replayed") {
    return Object.freeze({
      approval: Object.freeze({
        approvedAt: result.approvedAt,
        approvalId: result.approvalId,
        replayed: result.replayed,
        rootLockVersion: result.strategyRootLockVersion,
        strategyId: result.strategyId,
        versionId: result.strategyVersionId,
        versionNumber: result.strategyVersionNumber,
      }),
      ok: true,
      outcome: result.outcome,
    });
  }
  return Object.freeze({ error: approvalErrors[result.outcome], ok: false });
}
