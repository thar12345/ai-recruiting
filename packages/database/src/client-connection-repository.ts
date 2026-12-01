import type {
  ClientConnectionPort,
  CompanyClientConnectionInvitation,
  CompanyClientConnectionRecord,
  DisconnectClientConnectionResult,
  LoadCompanyClientConnectionsPortResult,
  NarrowClientConnectionSourcesResult,
} from "@provena/application";
import {
  clientConnectionDisconnectReasons,
  clientConnectionStoredEndReasons,
  clientContextSourceGroups,
  type ClientContextSourceGroup,
} from "@provena/domain";

import {
  fail,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNullableMember,
  readNullableString,
  readNullableTimestampText,
  readRecord,
  readRows,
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
function lockVersion(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) fail();
  return value;
}
function outcomeOf(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("outcome" in value))
    fail();
  return value.outcome;
}
function sourceGroupList(value: unknown): readonly ClientContextSourceGroup[] {
  if (!Array.isArray(value)) fail();
  return value.map((item) => readMember(item, clientContextSourceGroups));
}

/** Null until the assistant first reported; otherwise unique known groups in name order. */
function reportedGroups(
  value: unknown,
): readonly ClientContextSourceGroup[] | null {
  if (value === null) return null;
  const groups = sourceGroupList(value);
  for (let index = 1; index < groups.length; index += 1) {
    const previous = groups[index - 1];
    const current = groups[index];
    if (previous === undefined || current === undefined || previous >= current)
      fail();
  }
  return groups;
}

const sourceGrantKeys = [
  "sourceGroup",
  "granted",
  "changedByKind",
  "changedAt",
] as const;

function sourceGrants(value: unknown) {
  const grants = readRows(value, sourceGrantKeys).map((row) => ({
    sourceGroup: readMember(row.sourceGroup, clientContextSourceGroups),
    granted: readBoolean(row.granted),
    changedByKind: readMember(row.changedByKind, ["client", "member"]),
    changedAt: readTimestampText(row.changedAt),
  }));
  if (
    grants.length !== clientContextSourceGroups.length ||
    new Set(grants.map((grant) => grant.sourceGroup)).size !== grants.length
  )
    fail();
  return grants;
}

const connectionKeys = [
  "connectionId",
  "contactName",
  "contactTitle",
  "contactEmail",
  "assistant",
  "status",
  "connectedAt",
  "endedAt",
  "endReason",
  "disconnectReason",
  "lastSeenAt",
  "companyDomainMismatch",
  "lockVersion",
  "refreshExpiresAt",
  "pendingCodeExpiresAt",
  "callsLast7Days",
  "openRequest",
  "reportedSourceGroups",
  "sourcesReportedAt",
  "sourceGroups",
] as const;

function connection(value: unknown): CompanyClientConnectionRecord {
  const row = readRecord(value, connectionKeys);
  const base = {
    connectionId: readUuid(row.connectionId),
    contactName: readString(row.contactName),
    contactTitle: readString(row.contactTitle),
    contactEmail: readString(row.contactEmail),
    assistant: readMember(row.assistant, ["claude", "chatgpt", "other"]),
    connectedAt: readTimestampText(row.connectedAt),
    lastSeenAt: readNullableTimestampText(row.lastSeenAt),
    companyDomainMismatch: readBoolean(row.companyDomainMismatch),
    lockVersion: readInteger(row.lockVersion, 0),
    refreshExpiresAt: readNullableTimestampText(row.refreshExpiresAt),
    pendingCodeExpiresAt: readNullableTimestampText(row.pendingCodeExpiresAt),
    callsLast7Days: readInteger(row.callsLast7Days, 0),
    openRequest: readBoolean(row.openRequest),
    reportedSourceGroups: reportedGroups(row.reportedSourceGroups),
    sourcesReportedAt: readNullableTimestampText(row.sourcesReportedAt),
    sourceGroups: sourceGrants(row.sourceGroups),
  };
  if (
    (base.reportedSourceGroups === null) !==
    (base.sourcesReportedAt === null)
  )
    fail();
  const status = readMember(row.status, ["active", "inactive"]);
  if (status === "active") {
    if (
      row.endedAt !== null ||
      row.endReason !== null ||
      row.disconnectReason !== null
    )
      fail();
    return {
      ...base,
      status,
      endedAt: null,
      endReason: null,
      disconnectReason: null,
    };
  }
  const endReason = readMember(row.endReason, clientConnectionStoredEndReasons);
  const disconnectReason = readNullableMember(
    row.disconnectReason,
    clientConnectionDisconnectReasons,
  );
  // A reason code exists exactly when a Member ended the connection.
  if ((endReason === "member_disconnect") !== (disconnectReason !== null))
    fail();
  return {
    ...base,
    status,
    endedAt: readTimestampText(row.endedAt),
    endReason,
    disconnectReason,
  };
}

const invitationKeys = [
  "invitationId",
  "contactEmail",
  "contactName",
  "status",
  "createdAt",
  "expiresAt",
  "openedAt",
  "invitedByName",
] as const;

function invitation(value: unknown): CompanyClientConnectionInvitation {
  const row = readRecord(value, invitationKeys);
  return {
    invitationId: readUuid(row.invitationId),
    contactEmail: readString(row.contactEmail),
    contactName: readNullableString(row.contactName),
    status: readMember(row.status, ["pending", "opened"]),
    createdAt: readTimestampText(row.createdAt),
    expiresAt: readTimestampText(row.expiresAt),
    openedAt: readNullableTimestampText(row.openedAt),
    invitedByName: readString(row.invitedByName),
  };
}

function loadResult(value: unknown): LoadCompanyClientConnectionsPortResult {
  if (outcomeOf(value) !== "loaded") {
    return {
      outcome: readMember(readRecord(value, ["outcome"]).outcome, [
        "actor_forbidden",
        "invalid_request",
        "not_found",
      ]),
    };
  }
  const row = readRecord(value, [
    "outcome",
    "companyId",
    "connections",
    "invitations",
  ]);
  if (!Array.isArray(row.connections) || !Array.isArray(row.invitations))
    fail();
  return {
    outcome: "loaded",
    companyId: readUuid(row.companyId),
    connections: row.connections.map(connection),
    invitations: row.invitations.map(invitation),
  };
}

function disconnectResult(value: unknown): DisconnectClientConnectionResult {
  switch (outcomeOf(value)) {
    case "disconnected": {
      const row = readRecord(value, [
        "outcome",
        "connectionId",
        "endedAt",
        "lockVersion",
      ]);
      return {
        outcome: "disconnected",
        connectionId: readUuid(row.connectionId),
        endedAt: readTimestampText(row.endedAt),
        lockVersion: readInteger(row.lockVersion, 1),
      };
    }
    case "already_inactive": {
      const row = readRecord(value, ["outcome", "endReason", "endedAt"]);
      return {
        outcome: "already_inactive",
        endReason: readMember(row.endReason, clientConnectionStoredEndReasons),
        endedAt: readTimestampText(row.endedAt),
      };
    }
    case "stale": {
      const row = readRecord(value, ["outcome", "lockVersion"]);
      return { outcome: "stale", lockVersion: readInteger(row.lockVersion, 0) };
    }
    default:
      return {
        outcome: readMember(readRecord(value, ["outcome"]).outcome, [
          "actor_forbidden",
          "invalid_request",
          "not_found",
        ]),
      };
  }
}

function narrowResult(value: unknown): NarrowClientConnectionSourcesResult {
  switch (outcomeOf(value)) {
    case "narrowed": {
      const row = readRecord(value, [
        "outcome",
        "allowedSourceGroups",
        "lockVersion",
      ]);
      const allowedSourceGroups = sourceGroupList(row.allowedSourceGroups);
      if (allowedSourceGroups.length === 0) fail();
      return {
        outcome: "narrowed",
        allowedSourceGroups,
        lockVersion: readInteger(row.lockVersion, 1),
      };
    }
    case "unchanged": {
      const row = readRecord(value, ["outcome", "lockVersion"]);
      return {
        outcome: "unchanged",
        lockVersion: readInteger(row.lockVersion, 0),
      };
    }
    case "cannot_widen": {
      const row = readRecord(value, ["outcome", "sourceGroups"]);
      const sourceGroups = sourceGroupList(row.sourceGroups);
      if (sourceGroups.length === 0) fail();
      return { outcome: "cannot_widen", sourceGroups };
    }
    case "stale": {
      const row = readRecord(value, ["outcome", "lockVersion"]);
      return { outcome: "stale", lockVersion: readInteger(row.lockVersion, 0) };
    }
    default:
      return {
        outcome: readMember(readRecord(value, ["outcome"]).outcome, [
          "actor_forbidden",
          "inactive",
          "invalid_request",
          "not_found",
        ]),
      };
  }
}

export function createClientConnectionRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): ClientConnectionPort {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    loadCompanyClientConnections: (actor, companyId) =>
      run(async () =>
        loadResult(
          document(
            await execute`select private.load_company_client_connections(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(companyId)}::uuid) as value`,
          ),
        ),
      ),
    disconnectClientConnection: (actor, command) =>
      run(async () => {
        if (!clientConnectionDisconnectReasons.includes(command.reason)) fail();
        return disconnectResult(
          document(
            await execute`select private.disconnect_client_connection(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.companyId)}::uuid, ${identifier(command.connectionId)}::uuid, ${command.reason}::text, ${lockVersion(command.expectedLockVersion)}::bigint, ${identifier(command.correlationId)}::uuid) as value`,
          ),
        );
      }),
    narrowClientConnectionSources: (actor, command) =>
      run(async () => {
        if (
          command.sourceGroups.length === 0 ||
          command.sourceGroups.some(
            (group) => !clientContextSourceGroups.includes(group),
          )
        )
          fail();
        return narrowResult(
          document(
            await execute`select private.narrow_client_connection_sources(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.companyId)}::uuid, ${identifier(command.connectionId)}::uuid, ${[...command.sourceGroups]}::text[], ${lockVersion(command.expectedLockVersion)}::bigint, ${identifier(command.correlationId)}::uuid) as value`,
          ),
        );
      }),
  };
}
