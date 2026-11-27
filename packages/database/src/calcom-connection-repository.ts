import type {
  CalcomConnectionList,
  CalcomConnectionPort,
  CalcomConnectionSettlement,
  CalcomConnectionWorkClaim,
  CalcomConnectionWorkerPort,
  CalcomDisconnectResult,
  CalcomHiringManager,
  CalcomInvitationCommandResult,
  PublicCalcomCommandResult,
  PublicCalcomInvitation,
} from "@provena/application";

import {
  fail,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNullableString,
  readNullableTimestampText,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readString,
  readTimestampText,
  readUuid,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

const envelopePattern =
  /^v1\.[0-9]{1,4}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,8192}$/u;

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
function envelope(value: string): string {
  if (!envelopePattern.test(value)) fail();
  return value;
}
function nullableEnvelope(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !envelopePattern.test(value)) fail();
  return value;
}
function outcomeOf(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("outcome" in value))
    fail();
  return value.outcome;
}

function invitationResult(value: unknown): CalcomInvitationCommandResult {
  if (outcomeOf(value) === "accepted") {
    const row = readRecord(value, ["outcome", "invitationId", "expiresAt"]);
    return {
      outcome: "accepted",
      invitationId: readUuid(row.invitationId),
      expiresAt: readTimestampText(row.expiresAt),
    };
  }
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, [
      "actor_forbidden",
      "invalid_request",
      "not_found",
      "idempotency_conflict",
    ]),
  };
}

function hiringManager(value: unknown): CalcomHiringManager {
  const row = readRecord(value, [
    "email",
    "roleTitles",
    "connection",
    "invitation",
  ]);
  if (!Array.isArray(row.roleTitles)) fail();
  let connection: CalcomHiringManager["connection"] = null;
  if (row.connection !== null) {
    const item = readRecord(row.connection, [
      "id",
      "status",
      "workOperation",
      "lastErrorCode",
      "connectedAt",
      "emailMismatch",
    ]);
    connection = {
      id: readUuid(item.id),
      status: readMember(item.status, [
        "pending",
        "connected",
        "degraded",
        "disconnected",
        "revoked",
      ]),
      workOperation:
        item.workOperation === null
          ? null
          : readMember(item.workOperation, ["setup", "teardown"] as const),
      lastErrorCode: readNullableString(item.lastErrorCode),
      connectedAt: readNullableTimestampText(item.connectedAt),
      emailMismatch: readBoolean(item.emailMismatch),
    };
  }
  let invitation: CalcomHiringManager["invitation"] = null;
  if (row.invitation !== null) {
    const item = readRecord(row.invitation, ["id", "status", "expiresAt"]);
    invitation = {
      id: readUuid(item.id),
      status: readMember(item.status, [
        "pending",
        "connecting",
        "connected",
        "failed",
        "expired",
      ]),
      expiresAt: readTimestampText(item.expiresAt),
    };
  }
  return {
    email: readString(row.email),
    roleTitles: row.roleTitles.map(readString),
    connection,
    invitation,
  };
}

function connectionList(value: unknown): CalcomConnectionList {
  if (outcomeOf(value) !== "loaded")
    return {
      outcome: readMember(readRecord(value, ["outcome"]).outcome, [
        "actor_forbidden",
        "not_found",
      ]),
    };
  const row = readRecord(value, ["outcome", "companyId", "hiringManagers"]);
  if (!Array.isArray(row.hiringManagers)) fail();
  return {
    outcome: "loaded",
    companyId: readUuid(row.companyId),
    hiringManagers: row.hiringManagers.map(hiringManager),
  };
}

function disconnectResult(value: unknown): CalcomDisconnectResult {
  if (outcomeOf(value) === "accepted") {
    const row = readRecord(value, [
      "outcome",
      "outboxEventId",
      "correlationId",
    ]);
    readUuid(row.correlationId);
    return {
      outcome: "accepted",
      outboxEventId: readNullableUuid(row.outboxEventId),
    };
  }
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, [
      "already_disconnected",
      "actor_forbidden",
      "invalid_request",
      "not_found",
    ]),
  };
}

function publicInvitation(value: unknown): PublicCalcomInvitation {
  if (outcomeOf(value) !== "loaded") {
    readMember(readRecord(value, ["outcome"]).outcome, ["unavailable"]);
    return { outcome: "unavailable" };
  }
  const row = readRecord(value, [
    "outcome",
    "invitationId",
    "companyName",
    "email",
    "expiresAt",
    "status",
    "errorCode",
  ]);
  return {
    outcome: "loaded",
    invitationId: readUuid(row.invitationId),
    companyName: readString(row.companyName),
    email: readString(row.email),
    expiresAt: readTimestampText(row.expiresAt),
    status: readMember(row.status, [
      "pending",
      "connecting",
      "connected",
      "failed",
      "disconnected",
    ]),
    errorCode: readNullableString(row.errorCode),
  };
}

function publicCommand(value: unknown): PublicCalcomCommandResult {
  if (outcomeOf(value) === "accepted") {
    const row = readRecord(value, [
      "outcome",
      "outboxEventId",
      "correlationId",
    ]);
    return {
      outcome: "accepted",
      outboxEventId: readNullableUuid(row.outboxEventId),
      correlationId: readNullableUuid(row.correlationId),
    };
  }
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, [
      "pending",
      "unavailable",
    ]),
  };
}

export function createCalcomConnectionRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): CalcomConnectionPort {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    createCalcomInvitation: (actor, command) =>
      run(async () =>
        invitationResult(
          document(
            await execute`select private.create_calcom_connect_invitation(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.companyId)}::uuid, ${command.email}::text, ${hash(command.tokenHash)}::text, ${identifier(command.idempotencyKey)}::uuid, ${identifier(command.correlationId)}::uuid) as value`,
          ),
        ),
      ),
    loadCalcomConnections: (actor, companyId) =>
      run(async () =>
        connectionList(
          document(
            await execute`select private.load_calcom_connections(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(companyId)}::uuid) as value`,
          ),
        ),
      ),
    disconnectCalcomConnection: (actor, command) =>
      run(async () =>
        disconnectResult(
          document(
            await execute`select private.disconnect_calcom_connection(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.connectionId)}::uuid, ${identifier(command.correlationId)}::uuid) as value`,
          ),
        ),
      ),
    loadCalcomInvitation: (tokenHash) =>
      run(async () =>
        publicInvitation(
          document(
            await execute`select private.load_calcom_connect_invitation(${hash(tokenHash)}::text) as value`,
          ),
        ),
      ),
    submitCalcomApiKey: (tokenHash, keyEnvelope) =>
      run(async () =>
        publicCommand(
          document(
            await execute`select private.submit_calcom_api_key(${hash(tokenHash)}::text, ${envelope(keyEnvelope)}::text) as value`,
          ),
        ),
      ),
    beginCalcomOAuth: (tokenHash, stateHash, verifierEnvelope) =>
      run(async () => {
        const value = document(
          await execute`select private.begin_calcom_oauth(${hash(tokenHash)}::text, ${hash(stateHash)}::text, ${envelope(verifierEnvelope)}::text) as value`,
        );
        return {
          outcome: readMember(readRecord(value, ["outcome"]).outcome, [
            "accepted",
            "unavailable",
          ]),
        };
      }),
    completeCalcomOAuth: (stateHash, codeEnvelope) =>
      run(async () =>
        publicCommand(
          document(
            await execute`select private.complete_calcom_oauth(${hash(stateHash)}::text, ${envelope(codeEnvelope)}::text) as value`,
          ),
        ),
      ),
    disconnectCalcomByInvitation: (tokenHash) =>
      run(async () =>
        publicCommand(
          document(
            await execute`select private.disconnect_calcom_connection_by_invitation(${hash(tokenHash)}::text) as value`,
          ),
        ),
      ),
  };
}

function workClaim(value: unknown): CalcomConnectionWorkClaim | null {
  if (value === null) return null;
  const row = readRecord(value, [
    "connectionId",
    "publicId",
    "operation",
    "authKind",
    "attempt",
    "credentialEnvelope",
    "verifierEnvelope",
    "accessTokenEnvelope",
    "refreshTokenEnvelope",
    "accessTokenExpiresAt",
    "webhookId",
  ]);
  return {
    connectionId: readUuid(row.connectionId),
    publicId: readUuid(row.publicId),
    operation: readMember(row.operation, ["setup", "teardown"]),
    authKind: readMember(row.authKind, ["api_key", "oauth"]),
    attempt: readInteger(row.attempt, 1),
    credentialEnvelope: nullableEnvelope(row.credentialEnvelope),
    verifierEnvelope: nullableEnvelope(row.verifierEnvelope),
    accessTokenEnvelope: nullableEnvelope(row.accessTokenEnvelope),
    refreshTokenEnvelope: nullableEnvelope(row.refreshTokenEnvelope),
    accessTokenExpiresAt: readNullableTimestampText(row.accessTokenExpiresAt),
    webhookId: readNullableString(row.webhookId),
  };
}

function settlementJson(settlement: CalcomConnectionSettlement): string {
  if (settlement.outcome === "connected") {
    envelope(settlement.accessTokenEnvelope);
    envelope(settlement.webhookSecretEnvelope);
    if (settlement.refreshTokenEnvelope !== null)
      envelope(settlement.refreshTokenEnvelope);
  }
  return JSON.stringify(settlement);
}

export function createCalcomConnectionWorkerRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): CalcomConnectionWorkerPort {
  return {
    async claimCalcomConnectionWork(connectionId, claimToken) {
      try {
        return workClaim(
          document(
            await execute`select private.claim_calcom_connection_work(${connectionId === null ? null : identifier(connectionId)}::uuid, ${identifier(claimToken)}::uuid) as value`,
          ),
        );
      } catch {
        throw createError();
      }
    },
    async settleCalcomConnectionWork(connectionId, claimToken, settlement) {
      try {
        return readMember(
          document(
            await execute`select private.settle_calcom_connection_work(${identifier(connectionId)}::uuid, ${identifier(claimToken)}::uuid, ${settlementJson(settlement)}::jsonb) as value`,
          ),
          ["settled", "claim_lost"] as const,
        );
      } catch {
        throw createError();
      }
    },
  };
}
