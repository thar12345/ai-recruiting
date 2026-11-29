import {
  deriveClientConnectionHealth,
  isClientConnectionDisconnectReason,
  normalizeClientSourceGroupSelection,
  type ClientConnectionDisconnectReason,
  type ClientConnectionFacts,
  type ClientConnectionHealth,
  type ClientConnectionStoredEndReason,
  type ClientContextSourceGroup,
} from "@provena/domain";

import type { OutreachActor } from "./outreach-sending.ts";

export type ClientConnectionAssistant = "claude" | "chatgpt" | "other";

export type ClientConnectionSourceGrant = Readonly<{
  sourceGroup: ClientContextSourceGroup;
  granted: boolean;
  changedByKind: "client" | "member";
  changedAt: string;
}>;

type ClientConnectionRecordBase = Readonly<{
  connectionId: string;
  contactName: string;
  contactTitle: string;
  contactEmail: string;
  assistant: ClientConnectionAssistant;
  connectedAt: string;
  lastSeenAt: string | null;
  companyDomainMismatch: boolean;
  lockVersion: number;
  /** Expiry of the newest refresh token of a live grant, if one was issued. */
  refreshExpiresAt: string | null;
  /** Expiry of an authorization code nobody has exchanged yet, if one is live. */
  pendingCodeExpiresAt: string | null;
  /** Every recorded call in a rolling seven days, whatever its outcome. */
  callsLast7Days: number;
  openRequest: boolean;
  /**
   * The kinds of source the assistant last said it can reach, sorted. Self-reported and
   * unverified; null until the assistant first reported.
   */
  reportedSourceGroups: readonly ClientContextSourceGroup[] | null;
  sourcesReportedAt: string | null;
  sourceGroups: readonly ClientConnectionSourceGrant[];
}>;

/**
 * One connection as the database stores it. An ended connection always says
 * when and why; an active one never does.
 */
export type CompanyClientConnectionRecord =
  | (ClientConnectionRecordBase &
      Readonly<{
        status: "active";
        endedAt: null;
        endReason: null;
        disconnectReason: null;
      }>)
  | (ClientConnectionRecordBase &
      Readonly<{
        status: "inactive";
        endedAt: string;
        endReason: ClientConnectionStoredEndReason;
        disconnectReason: ClientConnectionDisconnectReason | null;
      }>);

export type CompanyClientConnectionInvitation = Readonly<{
  invitationId: string;
  contactEmail: string;
  contactName: string | null;
  status: "pending" | "opened";
  createdAt: string;
  expiresAt: string;
  openedAt: string | null;
  invitedByName: string;
}>;

export type ClientConnectionRefusal =
  "actor_forbidden" | "invalid_request" | "not_found";

export type LoadCompanyClientConnectionsPortResult =
  | Readonly<{
      outcome: "loaded";
      companyId: string;
      connections: readonly CompanyClientConnectionRecord[];
      invitations: readonly CompanyClientConnectionInvitation[];
    }>
  | Readonly<{ outcome: ClientConnectionRefusal }>;

export type DisconnectClientConnectionPortCommand = Readonly<{
  companyId: string;
  connectionId: string;
  reason: ClientConnectionDisconnectReason;
  expectedLockVersion: number;
  correlationId: string;
}>;

export type DisconnectClientConnectionResult =
  | Readonly<{
      outcome: "disconnected";
      connectionId: string;
      endedAt: string;
      lockVersion: number;
    }>
  | Readonly<{
      outcome: "already_inactive";
      endReason: ClientConnectionStoredEndReason;
      endedAt: string;
    }>
  | Readonly<{ outcome: "stale"; lockVersion: number }>
  | Readonly<{ outcome: ClientConnectionRefusal }>;

export type NarrowClientConnectionSourcesPortCommand = Readonly<{
  companyId: string;
  connectionId: string;
  /** The full set of source groups to keep. Everything else is unticked. */
  sourceGroups: readonly ClientContextSourceGroup[];
  expectedLockVersion: number;
  correlationId: string;
}>;

export type NarrowClientConnectionSourcesResult =
  | Readonly<{
      outcome: "narrowed";
      allowedSourceGroups: readonly ClientContextSourceGroup[];
      lockVersion: number;
    }>
  | Readonly<{ outcome: "unchanged"; lockVersion: number }>
  | Readonly<{
      outcome: "cannot_widen";
      /** The requested groups the client never allowed or a Member already removed. */
      sourceGroups: readonly ClientContextSourceGroup[];
    }>
  | Readonly<{ outcome: "stale"; lockVersion: number }>
  | Readonly<{ outcome: ClientConnectionRefusal | "inactive" }>;

/** Web doors. Each takes the active Member pair and one Company. */
export interface ClientConnectionPort {
  loadCompanyClientConnections(
    actor: OutreachActor,
    companyId: string,
  ): Promise<LoadCompanyClientConnectionsPortResult>;
  disconnectClientConnection(
    actor: OutreachActor,
    command: DisconnectClientConnectionPortCommand,
  ): Promise<DisconnectClientConnectionResult>;
  narrowClientConnectionSources(
    actor: OutreachActor,
    command: NarrowClientConnectionSourcesPortCommand,
  ): Promise<NarrowClientConnectionSourcesResult>;
}

export type CompanyClientConnection = CompanyClientConnectionRecord &
  Readonly<{
    health: ClientConnectionHealth;
    /** The groups the assistant may still be asked about, sorted by name. */
    allowedSourceGroups: readonly ClientContextSourceGroup[];
  }>;

export type LoadCompanyClientConnectionsResult =
  | Readonly<{
      outcome: "loaded";
      companyId: string;
      connections: readonly CompanyClientConnection[];
      invitations: readonly CompanyClientConnectionInvitation[];
    }>
  | Readonly<{ outcome: ClientConnectionRefusal }>;

export type LoadCompanyClientConnectionsCommand = Readonly<{
  actor: OutreachActor;
  companyId: unknown;
  now: Date;
}>;

export type DisconnectClientConnectionCommand = Readonly<{
  actor: OutreachActor;
  companyId: unknown;
  connectionId: unknown;
  reason: unknown;
  expectedLockVersion: unknown;
  correlationId: unknown;
}>;

export type NarrowClientConnectionSourcesCommand = Readonly<{
  actor: OutreachActor;
  companyId: unknown;
  connectionId: unknown;
  sourceGroups: unknown;
  expectedLockVersion: unknown;
  correlationId: unknown;
}>;

const invalidRequest = Object.freeze({
  outcome: "invalid_request" as const,
});
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

function isActor(actor: OutreachActor): boolean {
  return isUuid(actor.actorMemberId) && isUuid(actor.actorAuthUserId);
}

function isLockVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function parseTimestamp(value: string): Date {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new TypeError("Invalid timestamp.");
  return parsed;
}

function factsOf(record: CompanyClientConnectionRecord): ClientConnectionFacts {
  if (record.status === "inactive") {
    return {
      status: "inactive",
      endedAt: parseTimestamp(record.endedAt),
      endReason: record.endReason,
    };
  }
  const optional = (value: string | null) =>
    value === null ? null : parseTimestamp(value);
  return {
    status: "active",
    connectedAt: parseTimestamp(record.connectedAt),
    lastSeenAt: optional(record.lastSeenAt),
    refreshExpiresAt: optional(record.refreshExpiresAt),
    pendingCodeExpiresAt: optional(record.pendingCodeExpiresAt),
    openRequest: record.openRequest,
  };
}

function allowedGroups(
  record: CompanyClientConnectionRecord,
): readonly ClientContextSourceGroup[] {
  return record.sourceGroups
    .filter((row) => row.granted)
    .map((row) => row.sourceGroup)
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

/**
 * Read a Company's client connections and open links. Each connection comes
 * back with its derived health at `now` and the groups still allowed. Health
 * is never stored: an expired refresh token or a silent connection shows up
 * here without anything having been written.
 */
export async function loadCompanyClientConnections(
  port: Pick<ClientConnectionPort, "loadCompanyClientConnections">,
  command: LoadCompanyClientConnectionsCommand,
): Promise<LoadCompanyClientConnectionsResult> {
  if (!isActor(command.actor) || !isUuid(command.companyId))
    return invalidRequest;
  const loaded = await port.loadCompanyClientConnections(
    command.actor,
    command.companyId,
  );
  if (loaded.outcome !== "loaded") return loaded;
  return {
    outcome: "loaded",
    companyId: loaded.companyId,
    invitations: loaded.invitations,
    connections: loaded.connections.map((record) => ({
      ...record,
      health: deriveClientConnectionHealth(factsOf(record), command.now),
      allowedSourceGroups: allowedGroups(record),
    })),
  };
}

/**
 * Disconnect a connection for a closed reason. The expected version is the one
 * the Member saw, so a connection that changed underneath them comes back as
 * `stale` instead of being ended on old information.
 */
export async function disconnectClientConnection(
  port: Pick<ClientConnectionPort, "disconnectClientConnection">,
  command: DisconnectClientConnectionCommand,
): Promise<DisconnectClientConnectionResult> {
  if (
    !isActor(command.actor) ||
    !isUuid(command.companyId) ||
    !isUuid(command.connectionId) ||
    !isClientConnectionDisconnectReason(command.reason) ||
    !isLockVersion(command.expectedLockVersion) ||
    !isUuid(command.correlationId)
  )
    return invalidRequest;
  return port.disconnectClientConnection(command.actor, {
    companyId: command.companyId,
    connectionId: command.connectionId,
    reason: command.reason,
    expectedLockVersion: command.expectedLockVersion,
    correlationId: command.correlationId,
  });
}

/**
 * Untick source groups. The input is the full set to keep, which must be a
 * non-empty list of known groups with no repeats. Ticking a group the client
 * did not allow is refused by the database, not here, because only it knows
 * the current grants.
 */
export async function narrowClientConnectionSources(
  port: Pick<ClientConnectionPort, "narrowClientConnectionSources">,
  command: NarrowClientConnectionSourcesCommand,
): Promise<NarrowClientConnectionSourcesResult> {
  const selection = normalizeClientSourceGroupSelection(command.sourceGroups);
  if (
    !isActor(command.actor) ||
    !isUuid(command.companyId) ||
    !isUuid(command.connectionId) ||
    !selection.ok ||
    !isLockVersion(command.expectedLockVersion) ||
    !isUuid(command.correlationId)
  )
    return invalidRequest;
  return port.narrowClientConnectionSources(command.actor, {
    companyId: command.companyId,
    connectionId: command.connectionId,
    sourceGroups: selection.groups,
    expectedLockVersion: command.expectedLockVersion,
    correlationId: command.correlationId,
  });
}
