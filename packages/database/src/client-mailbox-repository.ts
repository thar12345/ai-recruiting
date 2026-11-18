import type {
  ClientMailboxPort,
  ClientMailboxRemediation,
  ClientMailboxWorkerPort,
  ClientMailboxList,
  ClientMailboxCommandResult,
  PublicClientMailboxInvitation,
  ClientMailboxWorkClaim,
} from "@provena/application";
import {
  readRecord,
  readSingleRow,
  readUuid,
  readString,
  readInteger,
  readBoolean,
  readMember,
  readNullableString,
  readTimestampText,
  normalizeUuidInput,
  fail,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

const invitationStatuses = [
  "pending",
  "connecting",
  "connected",
  "revoked",
  "expired",
  "failed",
  "uncertain",
] as const;
function document(rows: unknown) {
  return readSingleRow(rows, ["value"]).value;
}
function identifier(value: string) {
  const id = normalizeUuidInput(value);
  if (id === null) fail();
  return id;
}
function hash(value: string) {
  if (!/^[a-f0-9]{64}$/u.test(value)) fail();
  return value;
}
function result(value: unknown): ClientMailboxCommandResult {
  const row = readRecord(
    value,
    typeof value === "object" &&
      value !== null &&
      "outcome" in value &&
      value.outcome === "accepted"
      ? ["outcome", "resourceId", "lockVersion", "expiresAt"]
      : ["outcome"],
  );
  if (row.outcome === "accepted")
    return {
      outcome: "accepted",
      resourceId: readUuid(row.resourceId),
      lockVersion: readInteger(row.lockVersion, 0),
      expiresAt:
        row.expiresAt === null ? null : readTimestampText(row.expiresAt),
    };
  return {
    outcome: readMember(row.outcome, [
      "actor_forbidden",
      "invalid_request",
      "not_found",
      "state_conflict",
      "idempotency_conflict",
      "mailbox_in_use",
      "provider_unavailable",
      "address_in_use",
    ]),
  };
}
function list(value: unknown): ClientMailboxList {
  if (typeof value !== "object" || value === null || !("outcome" in value))
    fail();
  if (value.outcome !== "loaded")
    return {
      outcome: readMember(readRecord(value, ["outcome"]).outcome, [
        "actor_forbidden",
        "not_found",
        "invalid_request",
      ]),
    };
  const row = readRecord(value, [
    "outcome",
    "companyId",
    "roleId",
    "mailboxes",
    "invitations",
  ]);
  if (!Array.isArray(row.mailboxes) || !Array.isArray(row.invitations)) fail();
  return {
    outcome: "loaded",
    companyId: readUuid(row.companyId),
    roleId: row.roleId === null ? null : readUuid(row.roleId),
    mailboxes: row.mailboxes.map((value) => {
      const item = readRecord(value, [
        "id",
        "email",
        "roleId",
        "roleTitle",
        "lockVersion",
        "status",
      ]);
      return {
        id: readUuid(item.id),
        email: readString(item.email),
        roleId: item.roleId === null ? null : readUuid(item.roleId),
        roleTitle: readNullableString(item.roleTitle),
        lockVersion: readInteger(item.lockVersion, 0),
        status: readMember(item.status, [
          "connected",
          "disconnecting",
          "disconnected",
        ]),
      };
    }),
    invitations: row.invitations.map((value) => {
      const item = readRecord(value, [
        "id",
        "email",
        "expiresAt",
        "status",
        "remediationRequired",
        "lockVersion",
      ]);
      return {
        id: readUuid(item.id),
        email: readString(item.email),
        expiresAt: readTimestampText(item.expiresAt),
        status: readMember(item.status, invitationStatuses),
        remediationRequired: readBoolean(item.remediationRequired),
        lockVersion: readInteger(item.lockVersion, 0),
      };
    }),
  };
}
function invitation(
  value: unknown,
  kind: "connect" | "admin",
): PublicClientMailboxInvitation {
  if (typeof value !== "object" || value === null || !("outcome" in value))
    fail();
  if (value.outcome !== "loaded") {
    readMember(readRecord(value, ["outcome"]).outcome, ["unavailable"]);
    return { outcome: "unavailable" };
  }
  const row = readRecord(value, [
    "outcome",
    "companyName",
    "roleTitle",
    "email",
    "expiresAt",
    "status",
    "authorizationUrl",
    "remediationRequired",
  ]);
  const url = readNullableString(row.authorizationUrl);
  if (
    url !== null &&
    (kind === "admin" ||
      url.length > 8192 ||
      new URL(url).origin !== "https://accounts.google.com")
  )
    fail();
  return {
    outcome: "loaded",
    companyName: readString(row.companyName),
    roleTitle: readNullableString(row.roleTitle),
    email: readString(row.email),
    expiresAt: readTimestampText(row.expiresAt),
    status: readMember(row.status, invitationStatuses),
    authorizationUrl: url,
    remediationRequired: readBoolean(row.remediationRequired),
  };
}
function remediation(value: unknown): ClientMailboxRemediation {
  if (typeof value !== "object" || value === null || !("outcome" in value))
    fail();
  if (value.outcome !== "loaded")
    return {
      outcome: readMember(readRecord(value, ["outcome"]).outcome, [
        "actor_forbidden",
        "not_found",
      ]),
    };
  const row = readRecord(value, [
    "outcome",
    "invitationId",
    "lockVersion",
    "entries",
  ]);
  if (!Array.isArray(row.entries)) fail();
  return {
    outcome: "loaded",
    invitationId: readUuid(row.invitationId),
    lockVersion: readInteger(row.lockVersion, 0),
    entries: row.entries.map((value) => {
      const item = readRecord(value, [
        "sessionId",
        "observedEmail",
        "canResolve",
        "reason",
        "createdAt",
        "resolvedAt",
      ]);
      return {
        sessionId: readUuid(item.sessionId),
        observedEmail: readNullableString(item.observedEmail),
        canResolve: readBoolean(item.canResolve),
        reason: readMember(item.reason, [
          "wrong_address",
          "revoked",
          "expired",
          "ownership_conflict",
          "connection_unconfirmed",
        ]),
        createdAt: readTimestampText(item.createdAt),
        resolvedAt:
          item.resolvedAt === null ? null : readTimestampText(item.resolvedAt),
      };
    }),
  };
}
export function createClientMailboxRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): ClientMailboxPort {
  return {
    async loadClientMailboxRemediation(actor, invitationId) {
      try {
        return remediation(
          document(
            await execute`select private.load_client_mailbox_remediation(${identifier(actor.actorMemberId)}::uuid,${identifier(actor.actorAuthUserId)}::uuid,${identifier(invitationId)}::uuid) as value`,
          ),
        );
      } catch {
        throw createError();
      }
    },
    async commandClientMailbox(actor, command) {
      try {
        return result(
          document(
            await execute`select private.command_client_mailbox(${identifier(actor.actorMemberId)}::uuid,${identifier(actor.actorAuthUserId)}::uuid,${JSON.stringify(command)}::jsonb) as value`,
          ),
        );
      } catch {
        throw createError();
      }
    },
    async loadClientMailboxes(actor, scope) {
      try {
        return list(
          document(
            await execute`select private.load_client_mailboxes(${identifier(actor.actorMemberId)}::uuid,${identifier(actor.actorAuthUserId)}::uuid,${identifier(scope.companyId)}::uuid,${scope.roleId === null ? null : identifier(scope.roleId)}::uuid) as value`,
          ),
        );
      } catch {
        throw createError();
      }
    },
    async loadClientMailboxInvitation(tokenHash, kind) {
      try {
        return invitation(
          document(
            await execute`select private.load_client_mailbox_invitation(${hash(tokenHash)}::text,${kind}::text) as value`,
          ),
          kind,
        );
      } catch {
        throw createError();
      }
    },
    async requestClientMailboxConnection(tokenHash) {
      try {
        const row = readRecord(
          document(
            await execute`select private.request_client_mailbox_connection(${hash(tokenHash)}::text) as value`,
          ),
          ["outcome"],
        );
        return {
          outcome: readMember(row.outcome, [
            "accepted",
            "pending",
            "unavailable",
          ]),
        };
      } catch {
        throw createError();
      }
    },
  };
}
export function createClientMailboxWorkerRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): ClientMailboxWorkerPort {
  return {
    async claimClientMailboxWork(): Promise<ClientMailboxWorkClaim | null> {
      try {
        const value = document(
          await execute`select private.claim_client_mailbox_work() as value`,
        );
        if (value === null) return null;
        const row = readRecord(value, [
          "id",
          "claimToken",
          "correlationId",
          "operation",
          "providerConnectionId",
          "providerWorkspaceId",
          "sessionId",
          "email",
        ]);
        return {
          id: readUuid(row.id),
          claimToken: readUuid(row.claimToken),
          correlationId: readUuid(row.correlationId),
          operation: readMember(row.operation, [
            "initialize",
            "poll",
            "disconnect",
          ]),
          providerConnectionId: readUuid(row.providerConnectionId),
          providerWorkspaceId:
            row.providerWorkspaceId === null
              ? null
              : readUuid(row.providerWorkspaceId),
          sessionId: readNullableString(row.sessionId),
          email: readNullableString(row.email),
        };
      } catch {
        throw createError();
      }
    },
    async settleClientMailboxWork(claim, providerResult) {
      try {
        await execute`select private.settle_client_mailbox_work(${identifier(claim.id)}::uuid,${identifier(claim.claimToken)}::uuid,${JSON.stringify(providerResult)}::jsonb)::text`;
      } catch {
        throw createError();
      }
    },
  };
}
