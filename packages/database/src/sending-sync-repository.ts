import {
  connectionStatuses,
  isValidConnectionProbe,
  isValidConnectionQuery,
  isValidInboxWarmupWrite,
  isValidProvisionedMailbox,
  isValidSyncBatchQuery,
  sendingDomainStatuses,
  type ConnectionState,
  type ConnectionStatus,
  type ObservationResult,
  type SendingDomainStatus,
  type SendingSyncStore,
  type SyncMailboxCandidate,
} from "@provena/application";
import {
  isSendingInboxOrigin,
  inboxWarmupStatuses,
  type InboxWarmupStatus,
} from "@provena/domain";

export type SendingSyncQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/**
 * `invalid_input` is refused before any query runs, `invalid_result` means the
 * database answered with a shape the adapter will not trust, and
 * `query_failed` is the query itself failing, which includes the function
 * refusing the write (a retired mailbox, a mismatched address). A caller that
 * retries an outage must not retry a rejected input, so the three are kept
 * apart.
 */
export type SendingSyncRepositoryErrorCode =
  "invalid_input" | "invalid_result" | "query_failed";

export class SendingSyncRepositoryError extends Error {
  readonly code: SendingSyncRepositoryErrorCode;

  constructor(code: SendingSyncRepositoryErrorCode) {
    super(`Sending sync repository failure: ${code}.`);
    this.name = "SendingSyncRepositoryError";
    this.code = code;
  }
}

type ErrorFactory = (code: SendingSyncRepositoryErrorCode) => Error;

const defaultErrorFactory: ErrorFactory = (code) =>
  new SendingSyncRepositoryError(code);

/**
 * The store's members under names that are unambiguous on the runtime
 * `Database` handle, where several ports meet; `sendingSyncStoreFor` maps them
 * back onto the port for the sync.
 */
export interface SendingSyncDatabaseStore {
  readonly recordSendingMailboxIdentityObservation: SendingSyncStore["recordIdentityObservation"];
  readonly listMailboxesForSync: SendingSyncStore["listMailboxesForSync"];
  readonly loadProviderConnectionStatus: SendingSyncStore["loadConnectionStatus"];
  readonly recordProviderConnectionProbe: SendingSyncStore["recordConnectionProbe"];
  readonly recordSendingInboxObservation: SendingSyncStore["recordObservation"];
  readonly recordSendingInboxProvisioned: SendingSyncStore["recordProvisioned"];
}

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const labelPattern = /^[a-z][a-z0-9_]{0,63}$/u;
const maximumTextLength = 2_000;
const warmupStatuses: ReadonlySet<string> = new Set(inboxWarmupStatuses);
const domainStatuses: ReadonlySet<string> = new Set(sendingDomainStatuses);
const connectionStatusSet: ReadonlySet<string> = new Set(connectionStatuses);

const candidateKeys = Object.freeze([
  "email",
  "origin",
  "identityRevision",
  "firstName",
  "hasSent",
  "lastHealthSyncAt",
  "lastName",
  "providerMappingId",
  "sendingDomainId",
  "sendingInboxId",
  "title",
  "warmupStatus",
]);
const observationKeys = Object.freeze(["domainStatus", "inboxStatus"]);
const provisioningKeys = Object.freeze(["providerMappingId"]);
const probeKeys = Object.freeze(["recorded"]);
const connectionKeys = Object.freeze([
  "lastErrorCode",
  "lastHealthCheckAt",
  "status",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

async function runQuery(
  createError: ErrorFactory,
  query: () => Promise<unknown>,
): Promise<unknown> {
  try {
    return await query();
  } catch {
    throw createError("query_failed");
  }
}

function readRows(
  createError: ErrorFactory,
  rows: unknown,
  keys: readonly string[],
): readonly Record<string, unknown>[] {
  if (!Array.isArray(rows)) throw createError("invalid_result");
  return rows.map((row: unknown) => {
    if (!isRecord(row) || !hasExactKeys(row, keys)) {
      throw createError("invalid_result");
    }
    return row;
  });
}

function singleRow(
  createError: ErrorFactory,
  rows: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  const read = readRows(createError, rows, keys);
  const [row] = read;
  if (read.length !== 1 || row === undefined) {
    throw createError("invalid_result");
  }
  return row;
}

function readUuid(createError: ErrorFactory, value: unknown): string {
  if (typeof value !== "string" || !canonicalUuidPattern.test(value)) {
    throw createError("invalid_result");
  }
  return value;
}

function readNullableUuid(
  createError: ErrorFactory,
  value: unknown,
): string | null {
  return value === null ? null : readUuid(createError, value);
}

function readText(createError: ErrorFactory, value: unknown): string {
  if (
    typeof value !== "string" ||
    value.trim() === "" ||
    value.length > maximumTextLength
  ) {
    throw createError("invalid_result");
  }
  return value;
}

function readNullableLabel(
  createError: ErrorFactory,
  value: unknown,
): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !labelPattern.test(value)) {
    throw createError("invalid_result");
  }
  return value;
}

function readBoolean(createError: ErrorFactory, value: unknown): boolean {
  if (typeof value !== "boolean") throw createError("invalid_result");
  return value;
}

function readNullableDate(
  createError: ErrorFactory,
  value: unknown,
): Date | null {
  if (value === null) return null;
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw createError("invalid_result");
  }
  return value;
}

function readMember<T extends string>(
  createError: ErrorFactory,
  value: unknown,
  allowed: ReadonlySet<string>,
): T {
  if (typeof value !== "string" || !allowed.has(value)) {
    throw createError("invalid_result");
  }
  return value as T;
}

function mapCandidate(
  createError: ErrorFactory,
  row: Record<string, unknown>,
): SyncMailboxCandidate {
  if (
    !isSendingInboxOrigin(row.origin) ||
    (row.origin === "provisioned" && row.sendingDomainId === null) ||
    (row.origin === "client_connected" && row.sendingDomainId !== null)
  ) {
    throw createError("invalid_result");
  }
  return Object.freeze({
    origin: row.origin,
    identityRevision: readText(createError, row.identityRevision),
    email: readText(createError, row.email),
    firstName: readText(createError, row.firstName),
    hasSent: readBoolean(createError, row.hasSent),
    lastHealthSyncAt: readNullableDate(createError, row.lastHealthSyncAt),
    lastName: readText(createError, row.lastName),
    providerMappingId: readNullableUuid(createError, row.providerMappingId),
    sendingDomainId: readNullableUuid(createError, row.sendingDomainId),
    sendingInboxId: readUuid(createError, row.sendingInboxId),
    title: readText(createError, row.title),
    warmupStatus: readMember<InboxWarmupStatus>(
      createError,
      row.warmupStatus,
      warmupStatuses,
    ),
  });
}

/**
 * The worker-only store over the warm-up sync functions in `private`. The
 * functions decide what is stored; this adapter refuses an input they would
 * refuse, and refuses to believe an answer it cannot verify.
 */
export function createSendingSyncRepository(
  execute: SendingSyncQueryExecutor,
  createError: ErrorFactory = defaultErrorFactory,
): SendingSyncDatabaseStore {
  return Object.freeze({
    async recordSendingMailboxIdentityObservation(
      write: Parameters<SendingSyncStore["recordIdentityObservation"]>[0],
    ) {
      if (
        !canonicalUuidPattern.test(write.sendingInboxId) ||
        !/^[1-9][0-9]*$/u.test(write.identityRevision) ||
        (write.providerMappingId !== null &&
          !canonicalUuidPattern.test(write.providerMappingId)) ||
        !(write.observedAt instanceof Date) ||
        !Number.isFinite(write.observedAt.getTime()) ||
        [write.email, write.firstName, write.lastName].some(
          (value) => typeof value !== "string" || value.length > 320,
        )
      )
        throw createError("invalid_input");
      const result = singleRow(
        createError,
        await runQuery(
          createError,
          () => execute`
        select private.record_sending_mailbox_identity_observation(${write.sendingInboxId}::uuid,${write.identityRevision}::bigint,
        ${write.providerMappingId}::uuid,${write.email},${write.firstName},${write.lastName},${write.observedAt}::timestamptz) as status
      `,
        ),
        ["status"],
      );
      if (!["verified", "mismatch", "stale"].includes(String(result.status)))
        throw createError("invalid_result");
      return result.status as "verified" | "mismatch" | "stale";
    },
    async listMailboxesForSync(
      query: Parameters<SendingSyncStore["listMailboxesForSync"]>[0],
    ) {
      if (!isValidSyncBatchQuery(query)) throw createError("invalid_input");
      const rows = await runQuery(createError, () =>
        query.onlyUnobservedClientConnections === true
          ? execute`
          select
            listed.sending_inbox_id as "sendingInboxId",
            listed.sending_domain_id as "sendingDomainId",
            listed.email as "email",
            listed.origin as "origin",
            listed.identity_revision::text as "identityRevision",
            listed.first_name as "firstName",
            listed.last_name as "lastName",
            listed.title as "title",
            listed.warmup_status as "warmupStatus",
            listed.has_sent as "hasSent",
            listed.provider_mapping_id as "providerMappingId",
            listed.last_health_sync_at as "lastHealthSyncAt"
          from private.list_client_mailboxes_needing_initial_sync(
            ${query.limit}::pg_catalog.int4
          ) as listed
        `
          : execute`
          select
            listed.sending_inbox_id as "sendingInboxId",
            listed.sending_domain_id as "sendingDomainId",
            listed.email as "email",
            listed.origin as "origin",
            listed.identity_revision::text as "identityRevision",
            listed.first_name as "firstName",
            listed.last_name as "lastName",
            listed.title as "title",
            listed.warmup_status as "warmupStatus",
            listed.has_sent as "hasSent",
            listed.provider_mapping_id as "providerMappingId",
            listed.last_health_sync_at as "lastHealthSyncAt"
          from private.list_sending_inboxes_for_provider_sync(
            ${query.limit}::pg_catalog.int4
          ) as listed
        `,
      );
      return Object.freeze(
        readRows(createError, rows, candidateKeys).map((row) =>
          mapCandidate(createError, row),
        ),
      );
    },
    async loadProviderConnectionStatus(
      query: Parameters<SendingSyncStore["loadConnectionStatus"]>[0],
    ): Promise<ConnectionState | null> {
      if (!isValidConnectionQuery(query)) throw createError("invalid_input");
      const rows = await runQuery(
        createError,
        () => execute`
          select
            loaded.status as "status",
            loaded.last_health_check_at as "lastHealthCheckAt",
            loaded.last_error_code as "lastErrorCode"
          from private.load_provider_connection_status(
            ${query.provider}::pg_catalog.text
          ) as loaded
        `,
      );
      const read = readRows(createError, rows, connectionKeys);
      const [row] = read;
      if (read.length === 0 || row === undefined) return null;
      if (read.length !== 1) throw createError("invalid_result");
      return Object.freeze({
        lastErrorCode: readNullableLabel(createError, row.lastErrorCode),
        lastHealthCheckAt: readNullableDate(createError, row.lastHealthCheckAt),
        status: readMember<ConnectionStatus>(
          createError,
          row.status,
          connectionStatusSet,
        ),
      });
    },
    async recordProviderConnectionProbe(
      probe: Parameters<SendingSyncStore["recordConnectionProbe"]>[0],
    ) {
      if (!isValidConnectionProbe(probe)) throw createError("invalid_input");
      const rows = await runQuery(
        createError,
        () => execute`
          select true as "recorded"
          from private.record_provider_connection_probe(
            ${probe.provider}::pg_catalog.text,
            ${probe.status}::pg_catalog.text,
            ${probe.errorCode}::pg_catalog.text
          ) as recorded
        `,
      );
      const row = singleRow(createError, rows, probeKeys);
      if (row.recorded !== true) throw createError("invalid_result");
    },
    async recordSendingInboxObservation(
      write: Parameters<SendingSyncStore["recordObservation"]>[0],
    ): Promise<ObservationResult> {
      if (!isValidInboxWarmupWrite(write)) throw createError("invalid_input");
      const rows = await runQuery(
        createError,
        () => execute`
          select
            observed.inbox_status as "inboxStatus",
            observed.domain_status as "domainStatus"
          from private.record_sending_inbox_observation(
            ${write.sendingInboxId}::pg_catalog.uuid,
            ${write.warmupStatus}::pg_catalog.text,
            ${write.healthStatus}::pg_catalog.text,
            ${write.warmupStartedAt}::pg_catalog.timestamptz,
            ${write.warmupHealthScore}::pg_catalog.int2,
            ${write.warmupSentCount}::pg_catalog.int4,
            ${write.warmupInboxCount}::pg_catalog.int4,
            ${write.providerReportedDailyCap}::pg_catalog.int2,
            ${write.slowRampEnabled}::pg_catalog.bool,
            ${write.setupPending}::pg_catalog.bool,
            ${write.observedAt}::pg_catalog.timestamptz
          ) as observed
        `,
      );
      const row = singleRow(createError, rows, observationKeys);
      if (
        (write.origin === "client_connected") !==
        (row.domainStatus === null)
      ) {
        throw createError("invalid_result");
      }
      return Object.freeze({
        domainStatus:
          row.domainStatus === null
            ? null
            : readMember<SendingDomainStatus>(
                createError,
                row.domainStatus,
                domainStatuses,
              ),
        inboxStatus: readMember<InboxWarmupStatus>(
          createError,
          row.inboxStatus,
          warmupStatuses,
        ),
      });
    },
    async recordSendingInboxProvisioned(
      mailbox: Parameters<SendingSyncStore["recordProvisioned"]>[0],
    ) {
      if (!isValidProvisionedMailbox(mailbox)) {
        throw createError("invalid_input");
      }
      const rows = await runQuery(
        createError,
        () => execute`
          select private.record_sending_inbox_provisioned(
            ${mailbox.sendingInboxId}::pg_catalog.uuid,
            ${mailbox.externalId}::pg_catalog.text
          ) as "providerMappingId"
        `,
      );
      const row = singleRow(createError, rows, provisioningKeys);
      return Object.freeze({
        providerMappingId: readUuid(createError, row.providerMappingId),
      });
    },
  });
}

/** The port the sync takes, over a store's flat members. */
export function sendingSyncStoreFor(
  store: SendingSyncDatabaseStore,
): SendingSyncStore {
  const port: SendingSyncStore = {
    listMailboxesForSync: (query) => store.listMailboxesForSync(query),
    loadConnectionStatus: (query) => store.loadProviderConnectionStatus(query),
    recordConnectionProbe: (probe) =>
      store.recordProviderConnectionProbe(probe),
    recordObservation: (write) => store.recordSendingInboxObservation(write),
    recordIdentityObservation: (write) =>
      store.recordSendingMailboxIdentityObservation(write),
    recordProvisioned: (mailbox) =>
      store.recordSendingInboxProvisioned(mailbox),
  };
  return Object.freeze(port);
}
