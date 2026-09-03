import {
  compareCompanyBrainEdit,
  normalizeCompanyBrainEditSnapshot,
  type CompanyBrainEditSnapshot,
} from "@provena/domain";

import type { CompanyBrainReadPort } from "./company-brain.ts";

export type EditCompanyBrainCommand = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
  companyId: string;
  correlationId: string;
  expectedCurrentVersionId: string;
  expectedLockVersion: number;
  idempotencyKey: string;
  snapshot: CompanyBrainEditSnapshot;
}>;

export type EditCompanyBrainPortResult =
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
        | "no_op"
        | "not_found"
        | "stale";
      versionId: null;
      versionNumber: null;
      wasReplayed: false;
    }>;

export interface CompanyBrainEditPort {
  readonly editCompanyBrain: (
    command: EditCompanyBrainCommand,
  ) => Promise<EditCompanyBrainPortResult>;
}

export type EditCompanyBrainResult =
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
          | "company_brain_edit_conflict"
          | "company_brain_edit_forbidden"
          | "company_brain_edit_invalid"
          | "company_brain_edit_no_op"
          | "company_brain_edit_not_found";
        kind: "conflict" | "forbidden" | "not_found" | "validation";
      }>;
      ok: false;
    }>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

const errors = Object.freeze({
  actor_forbidden: Object.freeze({
    code: "company_brain_edit_forbidden" as const,
    kind: "forbidden" as const,
  }),
  idempotency_conflict: Object.freeze({
    code: "company_brain_edit_conflict" as const,
    kind: "conflict" as const,
  }),
  invalid_request: Object.freeze({
    code: "company_brain_edit_invalid" as const,
    kind: "validation" as const,
  }),
  no_op: Object.freeze({
    code: "company_brain_edit_no_op" as const,
    kind: "validation" as const,
  }),
  not_found: Object.freeze({
    code: "company_brain_edit_not_found" as const,
    kind: "not_found" as const,
  }),
  stale: Object.freeze({
    code: "company_brain_edit_conflict" as const,
    kind: "conflict" as const,
  }),
});

function validBase(command: EditCompanyBrainCommand): boolean {
  return (
    uuidPattern.test(command.actorAuthUserId) &&
    uuidPattern.test(command.actorMemberId) &&
    uuidPattern.test(command.companyId) &&
    uuidPattern.test(command.correlationId) &&
    uuidPattern.test(command.expectedCurrentVersionId) &&
    uuidPattern.test(command.idempotencyKey) &&
    Number.isSafeInteger(command.expectedLockVersion) &&
    command.expectedLockVersion >= 0
  );
}

function resultFromPort(
  result: EditCompanyBrainPortResult,
): EditCompanyBrainResult {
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
  return Object.freeze({ error: errors[result.outcome], ok: false });
}

/** Save one complete immutable edit against the exact current Company Brain. */
export async function editCompanyBrain(
  port: CompanyBrainReadPort & CompanyBrainEditPort,
  command: EditCompanyBrainCommand,
): Promise<EditCompanyBrainResult> {
  if (!validBase(command)) {
    return Object.freeze({ error: errors.invalid_request, ok: false });
  }
  const loaded = await port.loadCompanyBrain({
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    companyId: command.companyId,
  });
  if (loaded.outcome === "actor_forbidden") {
    return Object.freeze({ error: errors.actor_forbidden, ok: false });
  }
  const current = loaded.outcome === "loaded" ? loaded.value : null;
  if (
    current === null ||
    current.brainId === null ||
    current.currentVersion === null ||
    current.lockVersion === null
  ) {
    return Object.freeze({ error: errors.not_found, ok: false });
  }
  if (
    current.currentVersion.versionId !== command.expectedCurrentVersionId ||
    current.lockVersion !== command.expectedLockVersion
  ) {
    const normalizedSnapshot = normalizeCompanyBrainEditSnapshot(
      command.snapshot,
    );
    if (normalizedSnapshot === null) {
      return Object.freeze({ error: errors.invalid_request, ok: false });
    }
    return resultFromPort(
      await port.editCompanyBrain({ ...command, snapshot: normalizedSnapshot }),
    );
  }
  const compared = compareCompanyBrainEdit(
    current.currentVersion.sections,
    command.snapshot,
  );
  if (compared === null) {
    return Object.freeze({ error: errors.invalid_request, ok: false });
  }
  if (compared.changedSections.length === 0) {
    return Object.freeze({ error: errors.no_op, ok: false });
  }

  return resultFromPort(
    await port.editCompanyBrain({
      ...command,
      snapshot: compared.normalizedSnapshot,
    }),
  );
}
