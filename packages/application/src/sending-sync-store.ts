import {
  sendingDomainStatuses,
  isSendingInboxOrigin,
  type SendingInboxOrigin,
  type InboxWarmupStatus,
  type SendingDomainStatus,
} from "@provena/domain";

/**
 * The sync's side of Provena's own state: which mailboxes to ask the provider
 * about, and where each answer lands. The provider port reads; this port
 * writes. It is the database's contract as the worker sees it, and the
 * in-memory store in the testkit keeps the same rules so a use case fails in a
 * test the way it would against PostgreSQL.
 */

export type SendingSyncProvider = "instantly";

/**
 * The lifecycle the domain owns; re-exported here because the sync's
 * forward-only rule is stated in terms of its order.
 */
export { sendingDomainStatuses, type SendingDomainStatus };

/**
 * One mailbox the provider should be asked about. Carries the person so the
 * sync can compare what the provider holds with what Provena stored, and
 * `hasSent` so it knows whether that person may still be corrected at the
 * provider: an identity that has sent is frozen.
 */
export type SyncMailboxCandidate = Readonly<{
  origin: SendingInboxOrigin;
  identityRevision: string;
  email: string;
  firstName: string;
  hasSent: boolean;
  lastHealthSyncAt: Date | null;
  lastName: string;
  providerMappingId: string | null;
  sendingDomainId: string | null;
  sendingInboxId: string;
  title: string;
  warmupStatus: InboxWarmupStatus;
}>;

/** Every inbox status an observation may report. Retirement is an operator's act. */
export type ObservedInboxWarmupStatus = Exclude<InboxWarmupStatus, "retired">;

export const observedInboxWarmupStatuses = Object.freeze([
  "not_started",
  "warming",
  "ready",
  "paused",
  "failed",
] as const satisfies readonly ObservedInboxWarmupStatus[]);

/**
 * One observation of one mailbox, already translated out of the provider's
 * vocabulary. The store applies Provena's readiness gate on top: a `warming`
 * write whose clock and score clear both floors is stored as `ready`, and a
 * `ready` write that no longer clears them is stored as `warming`.
 *
 * `slowRampEnabled` is a plain boolean because the column is, and the store
 * refuses a null; a projection that has no reading must decide what it means
 * before writing.
 */
export type InboxWarmupWrite = Readonly<{
  origin: SendingInboxOrigin;
  /** A lowercase label such as `healthy` or `connection_error`. */
  healthStatus: string;
  observedAt: Date;
  /** Observed provider capacity; release stays bounded by it until configuration is verified. */
  providerReportedDailyCap: number | null;
  sendingInboxId: string;
  /** True while the provider is still setting the account up. */
  setupPending: boolean;
  slowRampEnabled: boolean;
  warmupHealthScore: number | null;
  warmupInboxCount: number | null;
  warmupSentCount: number | null;
  /** Provisioned mailboxes require a clock unless `not_started` or `failed`. */
  warmupStartedAt: Date | null;
  warmupStatus: ObservedInboxWarmupStatus;
}>;

/** What was stored, after the gate and the domain's forward-only rule. */
export type ObservationResult = Readonly<{
  domainStatus: SendingDomainStatus | null;
  inboxStatus: InboxWarmupStatus;
}>;

export type ConnectionStatus =
  "connected" | "degraded" | "disconnected" | "pending" | "revoked";

export const connectionStatuses = Object.freeze([
  "pending",
  "connected",
  "degraded",
  "disconnected",
  "revoked",
] as const satisfies readonly ConnectionStatus[]);

/** A probe observes; only an operator revokes. */
export type ProbedConnectionStatus = Exclude<ConnectionStatus, "revoked">;

export const probedConnectionStatuses = Object.freeze([
  "pending",
  "connected",
  "degraded",
  "disconnected",
] as const satisfies readonly ProbedConnectionStatus[]);

export type ConnectionProbe = Readonly<{
  /** A lowercase code such as `rate_limited`, or null when the probe succeeded. */
  errorCode: string | null;
  status: ProbedConnectionStatus;
}>;

export type ConnectionState = Readonly<{
  lastErrorCode: string | null;
  lastHealthCheckAt: Date | null;
  status: ConnectionStatus;
}>;

export type SyncBatchQuery = Readonly<{
  limit: number;
  onlyUnobservedClientConnections?: boolean;
}>;

export type ProvisionedMailbox = Readonly<{
  /** The provider's identity for the account: its address, as the provider spells it. */
  externalId: string;
  sendingInboxId: string;
}>;

export type ProvisioningRecord = Readonly<{ providerMappingId: string }>;

export type ConnectionQuery = Readonly<{ provider: SendingSyncProvider }>;

export type ConnectionProbeRecord = ConnectionProbe &
  Readonly<{ provider: SendingSyncProvider }>;

export type MailboxIdentityObservation = Readonly<{
  sendingInboxId: string;
  identityRevision: string;
  providerMappingId: string | null;
  email: string;
  firstName: string;
  lastName: string;
  observedAt: Date;
}>;

export interface SendingSyncStore {
  readonly recordIdentityObservation: (
    write: MailboxIdentityObservation,
  ) => Promise<"verified" | "mismatch" | "stale">;
  /** Live company mailboxes and mailboxes on live domains, oldest sync first. */
  readonly listMailboxesForSync: (
    query: SyncBatchQuery,
  ) => Promise<readonly SyncMailboxCandidate[]>;
  readonly loadConnectionStatus: (
    query: ConnectionQuery,
  ) => Promise<ConnectionState | null>;
  readonly recordConnectionProbe: (
    probe: ConnectionProbeRecord,
  ) => Promise<void>;
  readonly recordObservation: (
    write: InboxWarmupWrite,
  ) => Promise<ObservationResult>;
  /** Idempotent: the same mailbox provisioned again returns the same mapping. */
  readonly recordProvisioned: (
    mailbox: ProvisionedMailbox,
  ) => Promise<ProvisioningRecord>;
}

/**
 * The rules `private.record_sending_inbox_observation` and its siblings apply,
 * in one place so the database adapter and the in-memory store refuse the same
 * inputs before any write, and so a refused input is never mistaken for an
 * outage.
 */
export const maximumSyncBatchSize = 100;
const maximumSmallInt = 32_767;
const maximumInteger = 2_147_483_647;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const labelPattern = /^[a-z][a-z0-9_]{0,63}$/u;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

function isUsableDate(value: unknown): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

function isNullableInteger(
  value: unknown,
  minimum: number,
  maximum: number,
): value is number | null {
  return (
    value === null ||
    (typeof value === "number" &&
      Number.isInteger(value) &&
      value >= minimum &&
      value <= maximum)
  );
}

export function isValidSyncBatchQuery(query: SyncBatchQuery): boolean {
  return (
    Number.isInteger(query.limit) &&
    query.limit >= 1 &&
    query.limit <=
      (query.onlyUnobservedClientConnections === true
        ? 10
        : maximumSyncBatchSize) &&
    (query.onlyUnobservedClientConnections === undefined ||
      typeof query.onlyUnobservedClientConnections === "boolean")
  );
}

/** Whether a status may be stored without a warm-up clock. */
export function warmupStatusNeedsClock(
  status: ObservedInboxWarmupStatus,
): boolean {
  return status !== "not_started" && status !== "failed";
}

export function isValidInboxWarmupWrite(write: InboxWarmupWrite): boolean {
  return (
    isSendingInboxOrigin(write.origin) &&
    isUuid(write.sendingInboxId) &&
    observedInboxWarmupStatuses.includes(write.warmupStatus) &&
    typeof write.healthStatus === "string" &&
    labelPattern.test(write.healthStatus) &&
    (write.warmupStartedAt === null || isUsableDate(write.warmupStartedAt)) &&
    !(
      write.origin === "provisioned" &&
      write.warmupStartedAt === null &&
      warmupStatusNeedsClock(write.warmupStatus)
    ) &&
    isNullableInteger(write.warmupHealthScore, 0, 100) &&
    isNullableInteger(write.warmupSentCount, 0, maximumInteger) &&
    isNullableInteger(write.warmupInboxCount, 0, maximumInteger) &&
    isNullableInteger(write.providerReportedDailyCap, 1, maximumSmallInt) &&
    typeof write.slowRampEnabled === "boolean" &&
    typeof write.setupPending === "boolean" &&
    isUsableDate(write.observedAt)
  );
}

export function isValidProvisionedMailbox(
  mailbox: ProvisionedMailbox,
): boolean {
  return (
    isUuid(mailbox.sendingInboxId) &&
    typeof mailbox.externalId === "string" &&
    mailbox.externalId.trim() !== ""
  );
}

export function isValidConnectionQuery(query: ConnectionQuery): boolean {
  return query.provider === "instantly";
}

export function isValidConnectionProbe(probe: ConnectionProbeRecord): boolean {
  return (
    probe.provider === "instantly" &&
    probedConnectionStatuses.includes(probe.status) &&
    (probe.errorCode === null ||
      (typeof probe.errorCode === "string" &&
        labelPattern.test(probe.errorCode)))
  );
}

/**
 * The loggable projection of an observation: identifiers, statuses, numbers,
 * and instants. The mailbox's address and person never appear on a write, so
 * nothing here has to be withheld; the projection exists so telemetry has one
 * shape to log and the canary has one shape to check.
 */
export type SyncWriteDescription = Readonly<{
  healthStatus: string;
  observedAt: string;
  providerReportedDailyCap: number | null;
  sendingInboxId: string;
  setupPending: boolean;
  slowRampEnabled: boolean;
  warmupHealthScore: number | null;
  warmupInboxCount: number | null;
  warmupSentCount: number | null;
  warmupStartedAt: string | null;
  warmupStatus: ObservedInboxWarmupStatus;
}>;

export function describeSyncWrite(
  write: InboxWarmupWrite,
): SyncWriteDescription {
  return Object.freeze({
    healthStatus: write.healthStatus,
    observedAt: write.observedAt.toISOString(),
    providerReportedDailyCap: write.providerReportedDailyCap,
    sendingInboxId: write.sendingInboxId,
    setupPending: write.setupPending,
    slowRampEnabled: write.slowRampEnabled,
    warmupHealthScore: write.warmupHealthScore,
    warmupInboxCount: write.warmupInboxCount,
    warmupSentCount: write.warmupSentCount,
    warmupStartedAt: write.warmupStartedAt?.toISOString() ?? null,
    warmupStatus: write.warmupStatus,
  });
}
