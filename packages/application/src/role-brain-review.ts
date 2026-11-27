import {
  isValidRoleBrainEditSnapshot,
  isValidRoleBrainSeniorityBand,
  requireApprovedRoleBrain as requireApprovedRoleBrainDomain,
  type ApprovedRoleBrainRequirement,
  type RoleBrainEditSnapshot,
  type RoleBrainSeniorityBand,
} from "@provena/domain";

import type { RoleBrainActor } from "./role-brain.ts";

export type EditRoleBrainCommand = RoleBrainActor &
  Readonly<{
    correlationId: string;
    expectedCurrentVersionId: string;
    expectedLockVersion: number;
    idempotencyKey: string;
    roleId: string;
    /** The band the new version carries; null leaves the version with none. */
    seniorityBand: RoleBrainSeniorityBand | null;
    snapshot: RoleBrainEditSnapshot;
  }>;

export type EditRoleBrainPortResult =
  | Readonly<{
      outcome: "created" | "replayed";
      versionId: string;
      versionNumber: number;
      wasReplayed: boolean;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "idempotency_conflict"
        | "invalid_request"
        | "role_not_found"
        | "stale";
    }>;

export type ApproveRoleBrainCommand = RoleBrainActor &
  Readonly<{
    correlationId: string;
    expectedCurrentVersionId: string;
    expectedLockVersion: number;
    roleId: string;
  }>;

export type ApproveRoleBrainPortResult =
  | Readonly<{
      approvedVersionId: string;
      outcome: "approved" | "replayed";
      versionNumber: number;
      wasReplayed: boolean;
    }>
  | Readonly<{
      outcome:
        "actor_forbidden" | "invalid_version" | "role_not_found" | "stale";
    }>;

export type RoleBrainApprovalSnapshot = Readonly<{
  currentVersionId: string | null;
  latestApprovedVersionId: string | null;
  lockVersion: number;
  roleId: string;
  /** The band of the current version; null when it has none. */
  seniorityBand: RoleBrainSeniorityBand | null;
}>;

export type LoadRoleBrainApprovalPortResult =
  | Readonly<{ outcome: "actor_forbidden" | "role_not_found" }>
  | Readonly<{ approval: RoleBrainApprovalSnapshot; outcome: "loaded" }>;

export interface RoleBrainReviewPort {
  readonly approveRoleBrain: (
    command: ApproveRoleBrainCommand,
  ) => Promise<ApproveRoleBrainPortResult>;
  readonly editRoleBrain: (
    command: EditRoleBrainCommand,
  ) => Promise<EditRoleBrainPortResult>;
  readonly loadRoleBrainApproval: (
    query: RoleBrainActor & Readonly<{ roleId: string }>,
  ) => Promise<LoadRoleBrainApprovalPortResult>;
}

export type EditRoleBrainResult =
  | Readonly<{
      ok: true;
      version: Readonly<{
        id: string;
        versionNumber: number;
        wasReplayed: boolean;
      }>;
    }>
  | Readonly<{
      error: Readonly<{
        code:
          | "role_brain_edit_conflict"
          | "role_brain_edit_forbidden"
          | "role_brain_edit_invalid"
          | "role_brain_edit_role_not_found";
        kind: "conflict" | "forbidden" | "not_found" | "validation";
      }>;
      ok: false;
    }>;

export type ApproveRoleBrainResult =
  | Readonly<{
      approval: Readonly<{
        versionId: string;
        versionNumber: number;
        wasReplayed: boolean;
      }>;
      ok: true;
    }>
  | Readonly<{
      error: Readonly<{
        code:
          | "role_brain_approval_conflict"
          | "role_brain_approval_forbidden"
          | "role_brain_approval_invalid"
          | "role_brain_approval_role_not_found";
        kind: "conflict" | "forbidden" | "not_found" | "validation";
      }>;
      ok: false;
    }>;

export type LoadRoleBrainApprovalResult =
  | Readonly<{ approval: RoleBrainApprovalSnapshot; ok: true }>
  | Readonly<{
      error: Readonly<{
        code:
          | "role_brain_approval_forbidden"
          | "role_brain_approval_role_not_found";
        kind: "forbidden" | "not_found";
      }>;
      ok: false;
    }>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function validBase(
  command: RoleBrainActor &
    Readonly<{
      correlationId: string;
      expectedCurrentVersionId: string;
      expectedLockVersion: number;
      roleId: string;
    }>,
): boolean {
  return (
    uuidPattern.test(command.actorAuthUserId) &&
    uuidPattern.test(command.actorMemberId) &&
    uuidPattern.test(command.correlationId) &&
    uuidPattern.test(command.expectedCurrentVersionId) &&
    uuidPattern.test(command.roleId) &&
    Number.isSafeInteger(command.expectedLockVersion) &&
    command.expectedLockVersion >= 0
  );
}

export async function editRoleBrain(
  port: RoleBrainReviewPort,
  command: EditRoleBrainCommand,
): Promise<EditRoleBrainResult> {
  if (
    !validBase(command) ||
    !uuidPattern.test(command.idempotencyKey) ||
    !isValidRoleBrainEditSnapshot(command.snapshot) ||
    (command.seniorityBand !== null &&
      !isValidRoleBrainSeniorityBand(command.seniorityBand))
  ) {
    return Object.freeze({
      error: Object.freeze({
        code: "role_brain_edit_invalid",
        kind: "validation",
      }),
      ok: false,
    });
  }
  const result = await port.editRoleBrain(command);
  if (result.outcome === "created" || result.outcome === "replayed") {
    return Object.freeze({
      ok: true,
      version: Object.freeze({
        id: result.versionId,
        versionNumber: result.versionNumber,
        wasReplayed: result.wasReplayed,
      }),
    });
  }
  const errors = {
    actor_forbidden: {
      code: "role_brain_edit_forbidden",
      kind: "forbidden",
    },
    idempotency_conflict: {
      code: "role_brain_edit_conflict",
      kind: "conflict",
    },
    invalid_request: {
      code: "role_brain_edit_invalid",
      kind: "validation",
    },
    role_not_found: {
      code: "role_brain_edit_role_not_found",
      kind: "not_found",
    },
    stale: { code: "role_brain_edit_conflict", kind: "conflict" },
  } as const;
  return Object.freeze({
    error: Object.freeze(errors[result.outcome]),
    ok: false,
  });
}

export async function approveRoleBrain(
  port: RoleBrainReviewPort,
  command: ApproveRoleBrainCommand,
): Promise<ApproveRoleBrainResult> {
  if (!validBase(command)) {
    return Object.freeze({
      error: Object.freeze({
        code: "role_brain_approval_invalid",
        kind: "validation",
      }),
      ok: false,
    });
  }
  const result = await port.approveRoleBrain(command);
  if (result.outcome === "approved" || result.outcome === "replayed") {
    return Object.freeze({
      approval: Object.freeze({
        versionId: result.approvedVersionId,
        versionNumber: result.versionNumber,
        wasReplayed: result.wasReplayed,
      }),
      ok: true,
    });
  }
  const errors = {
    actor_forbidden: {
      code: "role_brain_approval_forbidden",
      kind: "forbidden",
    },
    invalid_version: {
      code: "role_brain_approval_invalid",
      kind: "validation",
    },
    role_not_found: {
      code: "role_brain_approval_role_not_found",
      kind: "not_found",
    },
    stale: { code: "role_brain_approval_conflict", kind: "conflict" },
  } as const;
  return Object.freeze({
    error: Object.freeze(errors[result.outcome]),
    ok: false,
  });
}

export async function loadRoleBrainApproval(
  port: RoleBrainReviewPort,
  query: RoleBrainActor & Readonly<{ roleId: string }>,
): Promise<LoadRoleBrainApprovalResult> {
  if (
    !uuidPattern.test(query.actorAuthUserId) ||
    !uuidPattern.test(query.actorMemberId) ||
    !uuidPattern.test(query.roleId)
  ) {
    return Object.freeze({
      error: Object.freeze({
        code: "role_brain_approval_forbidden",
        kind: "forbidden",
      }),
      ok: false,
    });
  }
  const result = await port.loadRoleBrainApproval(query);
  if (result.outcome === "loaded") {
    return Object.freeze({ approval: result.approval, ok: true });
  }
  return result.outcome === "actor_forbidden"
    ? Object.freeze({
        error: Object.freeze({
          code: "role_brain_approval_forbidden",
          kind: "forbidden",
        }),
        ok: false,
      })
    : Object.freeze({
        error: Object.freeze({
          code: "role_brain_approval_role_not_found",
          kind: "not_found",
        }),
        ok: false,
      });
}

/** Public A-owned guard for commands that require the exact approved version. */
export function requireApprovedRoleBrain(
  approval:
    | Readonly<{
        availability: "available";
        currentVersionId: string | null;
        latestApprovedVersionId: string | null;
      }>
    | Readonly<{ availability: "unavailable" }>,
): ApprovedRoleBrainRequirement {
  return requireApprovedRoleBrainDomain(approval);
}
