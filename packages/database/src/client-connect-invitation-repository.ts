import type {
  ClientConnectInvitationCommandResult,
  ClientConnectInvitationPort,
  ClientConnectRevokeResult,
  PublicClientConnectInvitation,
} from "@provena/application";

import {
  fail,
  normalizeUuidInput,
  readInteger,
  readMember,
  readNullableString,
  readRecord,
  readSingleRow,
  readString,
  readTimestampText,
  readUuid,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

function document(rows: unknown): unknown {
  return readSingleRow(rows, ["value"]).value;
}
function identifier(value: string): string {
  const id = normalizeUuidInput(value);
  if (id === null) fail();
  return id;
}
function hash(value: string): string {
  if (!/^[a-f0-9]{64}$/u.test(value)) fail();
  return value;
}
function outcomeOf(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("outcome" in value))
    fail();
  return value.outcome;
}

function createResult(value: unknown): ClientConnectInvitationCommandResult {
  if (outcomeOf(value) === "accepted") {
    const row = readRecord(value, [
      "outcome",
      "invitationId",
      "expiresAt",
      "lockVersion",
    ]);
    return {
      outcome: "accepted",
      invitationId: readUuid(row.invitationId),
      expiresAt: readTimestampText(row.expiresAt),
      lockVersion: readInteger(row.lockVersion, 0),
    };
  }
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, [
      "actor_forbidden",
      "company_exists",
      "idempotency_conflict",
      "invalid_request",
      "not_found",
    ]),
  };
}

function revokeResult(value: unknown): ClientConnectRevokeResult {
  if (outcomeOf(value) === "accepted") {
    const row = readRecord(value, ["outcome", "invitationId", "lockVersion"]);
    return {
      outcome: "accepted",
      invitationId: readUuid(row.invitationId),
      lockVersion: readInteger(row.lockVersion, 0),
    };
  }
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, [
      "actor_forbidden",
      "already_closed",
      "invalid_request",
      "not_found",
    ]),
  };
}

function publicInvitation(value: unknown): PublicClientConnectInvitation {
  if (outcomeOf(value) !== "loaded") {
    readMember(readRecord(value, ["outcome"]).outcome, ["unavailable"]);
    return { outcome: "unavailable" };
  }
  const row = readRecord(value, [
    "outcome",
    "invitationId",
    "invitedByName",
    "companyName",
    "contactName",
    "expiresAt",
  ]);
  return {
    outcome: "loaded",
    invitationId: readUuid(row.invitationId),
    invitedByName: readString(row.invitedByName),
    companyName: readString(row.companyName),
    contactName: readNullableString(row.contactName),
    expiresAt: readTimestampText(row.expiresAt),
  };
}

export function createClientConnectInvitationRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): ClientConnectInvitationPort {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    createClientConnectInvitation: (actor, command) =>
      run(async () => {
        const existing =
          command.company.kind === "existing" ? command.company : null;
        const proposed =
          command.company.kind === "new" ? command.company : null;
        return createResult(
          document(
            await execute`select private.create_client_connect_invitation(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${existing === null ? null : identifier(existing.companyId)}::uuid, ${proposed?.name ?? null}::text, ${proposed?.trainingUse ?? null}::text, ${command.contactEmail}::text, ${command.contactName}::text, ${hash(command.tokenHash)}::text, ${identifier(command.idempotencyKey)}::uuid, ${identifier(command.correlationId)}::uuid) as value`,
          ),
        );
      }),
    revokeClientConnectInvitation: (actor, command) =>
      run(async () =>
        revokeResult(
          document(
            await execute`select private.revoke_client_connect_invitation(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.invitationId)}::uuid, ${identifier(command.correlationId)}::uuid) as value`,
          ),
        ),
      ),
    openClientConnectInvitation: (tokenHash) =>
      run(async () =>
        publicInvitation(
          document(
            await execute`select private.open_client_connect_invitation(${hash(tokenHash)}::text) as value`,
          ),
        ),
      ),
  };
}
