import type {
  BookingConnectionList,
  BookingConnectionPort,
  BookingConnectionSettlement,
  BookingConnectionWorkClaim,
  BookingConnectionWorkerPort,
  BookingDisconnectResult,
  BookingHiringManager,
  BookingInvitationCommandResult,
  BookingTokenLease,
  BookingTokenLeaseStore,
  PublicBookingCommandResult,
  PublicBookingInvitation,
} from "@provena/application";

import {
  document,
  envelope,
  hash,
  identifier,
  nullableEnvelope,
  nullableIdentifier,
  outcomeOf,
  providerArgument,
  readBookingProvider,
  readNullableBookingProvider,
  readNullableLinkTool,
} from "./booking-repository-values.ts";
import {
  fail,
  readBoolean,
  readInteger,
  readMember,
  readNullableString,
  readNullableTimestampText,
  readNullableUuid,
  readRecord,
  readString,
  readTimestampText,
  readUuid,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

const authKinds = ["api_key", "oauth"] as const;

function invitationResult(value: unknown): BookingInvitationCommandResult {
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

function hiringManager(value: unknown): BookingHiringManager {
  const row = readRecord(value, [
    "email",
    "roleTitles",
    "roles",
    "connection",
    "invitation",
  ]);
  if (!Array.isArray(row.roleTitles) || !Array.isArray(row.roles)) fail();
  let connection: BookingHiringManager["connection"] = null;
  if (row.connection !== null) {
    const item = readRecord(row.connection, [
      "id",
      "provider",
      "status",
      "workOperation",
      "lastErrorCode",
      "connectedAt",
      "emailMismatch",
      "schedulingUrl",
    ]);
    connection = {
      id: readUuid(item.id),
      provider: readBookingProvider(item.provider),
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
      schedulingUrl: readNullableString(item.schedulingUrl),
    };
  }
  let invitation: BookingHiringManager["invitation"] = null;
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
    roles: row.roles.map((role: unknown) => {
      const item = readRecord(role, [
        "roleId",
        "title",
        "linkTool",
        "schedulingUrl",
      ]);
      return {
        roleId: readUuid(item.roleId),
        title: readString(item.title),
        linkTool: readNullableLinkTool(item.linkTool),
        schedulingUrl: readNullableString(item.schedulingUrl),
      };
    }),
    connection,
    invitation,
  };
}

function connectionList(value: unknown): BookingConnectionList {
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

function disconnectResult(value: unknown): BookingDisconnectResult {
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

function publicInvitation(value: unknown): PublicBookingInvitation {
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
    "provider",
    "liveProvider",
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
    provider: readNullableBookingProvider(row.provider),
    liveProvider: readNullableBookingProvider(row.liveProvider),
  };
}

function acceptedCommand(value: unknown) {
  const row = readRecord(value, ["outcome", "outboxEventId", "correlationId"]);
  return {
    outcome: "accepted" as const,
    outboxEventId: readNullableUuid(row.outboxEventId),
    correlationId: readNullableUuid(row.correlationId),
  };
}

/** The doors that predate a second provider never answer it. */
function publicCommand(
  value: unknown,
): Exclude<
  PublicBookingCommandResult,
  { outcome: "already_connected_other_provider" }
> {
  if (outcomeOf(value) === "accepted") return acceptedCommand(value);
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, [
      "pending",
      "unavailable",
    ]),
  };
}

function providerCommand(value: unknown): PublicBookingCommandResult {
  if (outcomeOf(value) === "accepted") return acceptedCommand(value);
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, [
      "pending",
      "unavailable",
      "already_connected_other_provider",
    ]),
  };
}

export function createBookingConnectionRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): BookingConnectionPort {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    createBookingInvitation: (actor, command) =>
      run(async () =>
        invitationResult(
          document(
            await execute`select private.create_booking_connect_invitation(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.companyId)}::uuid, ${command.email}::text, ${hash(command.tokenHash)}::text, ${identifier(command.idempotencyKey)}::uuid, ${identifier(command.correlationId)}::uuid) as value`,
          ),
        ),
      ),
    loadBookingConnections: (actor, companyId) =>
      run(async () =>
        connectionList(
          document(
            await execute`select private.load_booking_connections_v2(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(companyId)}::uuid) as value`,
          ),
        ),
      ),
    disconnectBookingConnection: (actor, command) =>
      run(async () =>
        disconnectResult(
          document(
            await execute`select private.disconnect_booking_connection(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.connectionId)}::uuid, ${identifier(command.correlationId)}::uuid) as value`,
          ),
        ),
      ),
    loadBookingInvitation: (tokenHash) =>
      run(async () =>
        publicInvitation(
          document(
            await execute`select private.load_booking_connect_invitation(${hash(tokenHash)}::text) as value`,
          ),
        ),
      ),
    loadAbandonedBookingOAuth: (tokenHash) =>
      run(async () =>
        readNullableBookingProvider(
          document(
            await execute`select private.load_abandoned_booking_oauth(${hash(tokenHash)}::text) as value`,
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
    closeBookingOAuth: (provider, stateHash) =>
      run(async () =>
        readMember(
          document(
            await execute`select private.close_booking_oauth(${providerArgument(provider)}::text, ${hash(stateHash)}::text) as value`,
          ),
          ["closed", "unavailable"] as const,
        ),
      ),
    beginBookingOAuth: (provider, command) =>
      run(async () => {
        const value = document(
          await execute`select private.begin_booking_oauth(${providerArgument(provider)}::text, ${hash(command.tokenHash)}::text, ${hash(command.stateHash)}::text, ${envelope(command.verifierEnvelope)}::text) as value`,
        );
        return {
          outcome: readMember(readRecord(value, ["outcome"]).outcome, [
            "accepted",
            "unavailable",
            "already_connected_other_provider",
          ]),
        };
      }),
    completeBookingOAuth: (provider, command) =>
      run(async () =>
        providerCommand(
          document(
            await execute`select private.complete_booking_oauth(${providerArgument(provider)}::text, ${hash(command.stateHash)}::text, ${envelope(command.codeEnvelope)}::text) as value`,
          ),
        ),
      ),
    disconnectBookingByInvitation: (tokenHash) =>
      run(async () =>
        publicCommand(
          document(
            await execute`select private.disconnect_booking_connection_by_invitation(${hash(tokenHash)}::text) as value`,
          ),
        ),
      ),
  };
}

function workClaim(
  value: unknown,
  provider: BookingConnectionWorkClaim["provider"],
): BookingConnectionWorkClaim | null {
  if (value === null) return null;
  const row = readRecord(value, [
    "connectionId",
    "publicId",
    "provider",
    "operation",
    "authKind",
    "attempt",
    "credentialEnvelope",
    "verifierEnvelope",
    "accessTokenEnvelope",
    "refreshTokenEnvelope",
    "accessTokenExpiresAt",
    "subscriptionId",
    "subscriptionCreator",
    "subscriptionResourceId",
  ]);
  // A claim of another provider would be decrypted with the wrong key.
  if (readBookingProvider(row.provider) !== provider) fail();
  return {
    connectionId: readUuid(row.connectionId),
    publicId: readUuid(row.publicId),
    provider,
    operation: readMember(row.operation, ["setup", "teardown"]),
    authKind: readMember(row.authKind, authKinds),
    attempt: readInteger(row.attempt, 1),
    credentialEnvelope: nullableEnvelope(row.credentialEnvelope),
    verifierEnvelope: nullableEnvelope(row.verifierEnvelope),
    accessTokenEnvelope: nullableEnvelope(row.accessTokenEnvelope),
    refreshTokenEnvelope: nullableEnvelope(row.refreshTokenEnvelope),
    accessTokenExpiresAt: readNullableTimestampText(row.accessTokenExpiresAt),
    subscriptionId: readNullableString(row.subscriptionId),
    subscriptionCreator: readNullableString(row.subscriptionCreator),
    subscriptionResourceId: readNullableString(row.subscriptionResourceId),
  };
}

function settlementJson(settlement: BookingConnectionSettlement): string {
  if (settlement.outcome === "connected") {
    envelope(settlement.accessTokenEnvelope);
    envelope(settlement.webhookSecretEnvelope);
    nullableEnvelope(settlement.refreshTokenEnvelope);
  }
  return JSON.stringify(settlement);
}

function tokenLease(value: unknown, connectionId: string): BookingTokenLease {
  const outcome = outcomeOf(value);
  if (outcome === "taken") {
    const row = readRecord(value, [
      "outcome",
      "connectionId",
      "provider",
      "authKind",
      "accessTokenEnvelope",
      "refreshTokenEnvelope",
      "accessTokenExpiresAt",
      "leaseExpiresAt",
    ]);
    if (readUuid(row.connectionId) !== connectionId) fail();
    readTimestampText(row.leaseExpiresAt);
    return {
      outcome: "taken",
      provider: readBookingProvider(row.provider),
      authKind: readMember(row.authKind, authKinds),
      accessTokenEnvelope: envelope(row.accessTokenEnvelope),
      refreshTokenEnvelope: nullableEnvelope(row.refreshTokenEnvelope),
      accessTokenExpiresAt: readNullableTimestampText(row.accessTokenExpiresAt),
    };
  }
  if (outcome === "busy") {
    readTimestampText(
      readRecord(value, ["outcome", "leaseExpiresAt"]).leaseExpiresAt,
    );
    return { outcome: "busy" };
  }
  readMember(readRecord(value, ["outcome"]).outcome, ["unavailable"]);
  return { outcome: "unavailable" };
}

function leaseSeconds(value: number): number {
  if (!Number.isInteger(value) || value < 10 || value > 300) fail();
  return value;
}

export function createBookingConnectionWorkerRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): BookingConnectionWorkerPort & BookingTokenLeaseStore {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    claimBookingConnectionWork: (provider, connectionId, claimToken) =>
      run(async () =>
        workClaim(
          document(
            await execute`select private.claim_booking_connection_work(${providerArgument(provider)}::text, ${nullableIdentifier(connectionId)}::uuid, ${identifier(claimToken)}::uuid) as value`,
          ),
          provider,
        ),
      ),
    settleBookingConnectionWork: (connectionId, claimToken, settlement) =>
      run(async () =>
        readMember(
          document(
            await execute`select private.settle_booking_connection_work(${identifier(connectionId)}::uuid, ${identifier(claimToken)}::uuid, ${settlementJson(settlement)}::jsonb) as value`,
          ),
          ["settled", "claim_lost"] as const,
        ),
      ),
    takeBookingTokenLease: (connectionId, leaseToken, seconds) =>
      run(async () => {
        const id = identifier(connectionId);
        return tokenLease(
          document(
            await execute`select private.take_booking_token_lease(${id}::uuid, ${identifier(leaseToken)}::uuid, ${leaseSeconds(seconds)}::integer) as value`,
          ),
          id,
        );
      }),
    storeBookingTokens: (connectionId, leaseToken, tokens) =>
      run(async () =>
        readMember(
          readRecord(
            document(
              await execute`select private.store_booking_tokens(${identifier(connectionId)}::uuid, ${identifier(leaseToken)}::uuid, ${nullableEnvelope(tokens.previousRefreshTokenEnvelope)}::text, ${envelope(tokens.accessTokenEnvelope)}::text, ${nullableEnvelope(tokens.refreshTokenEnvelope)}::text, ${tokens.accessTokenExpiresAt}::timestamptz) as value`,
            ),
            ["outcome"],
          ).outcome,
          ["stored", "lease_lost", "refresh_changed", "not_found"] as const,
        ),
      ),
    releaseBookingTokenLease: (connectionId, leaseToken) =>
      run(async () =>
        readMember(
          readRecord(
            document(
              await execute`select private.release_booking_token_lease(${identifier(connectionId)}::uuid, ${identifier(leaseToken)}::uuid) as value`,
            ),
            ["outcome"],
          ).outcome,
          ["released", "not_held"] as const,
        ),
      ),
  };
}
