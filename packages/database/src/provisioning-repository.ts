import {
  isValidRoleSendingIntentQuery,
  isValidRoleSendingMailboxIntentQuery,
  isValidSendingDomainFailure,
  isValidSendingDomainOrder,
  isValidSendingInboxOrderFailure,
  sendingDomainStatuses,
  type ProvisioningStore,
  type RoleSendingIntent,
  type RoleSendingIntentMailbox,
  type RoleSendingMailboxIntent,
  type SendingDomainStatus,
} from "@provena/application";
import {
  inboxWarmupStatuses,
  normalizeSendingForwardingDomain,
  type InboxWarmupStatus,
} from "@provena/domain";

export type ProvisioningQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/**
 * `invalid_input` is refused before any query runs, `invalid_result` means the
 * database answered with a shape the adapter will not trust, and
 * `query_failed` is the query itself failing, which includes the function
 * refusing the write (a domain past its order, a name that is not the
 * domain's own). A caller that retries an outage must not retry a rejected
 * input, so the three are kept apart.
 */
export type ProvisioningRepositoryErrorCode =
  "invalid_input" | "invalid_result" | "query_failed";

export class ProvisioningRepositoryError extends Error {
  readonly code: ProvisioningRepositoryErrorCode;

  constructor(code: ProvisioningRepositoryErrorCode) {
    super(`Provisioning repository failure: ${code}.`);
    this.name = "ProvisioningRepositoryError";
    this.code = code;
  }
}

type ErrorFactory = (code: ProvisioningRepositoryErrorCode) => Error;

const defaultErrorFactory: ErrorFactory = (code) =>
  new ProvisioningRepositoryError(code);

/**
 * The store's members under names that are unambiguous on the runtime
 * `Database` handle, where several ports meet; `provisioningStoreFor` maps
 * them back onto the port for the consumer.
 */
export interface ProvisioningDatabaseStore {
  readonly loadRoleSendingIntent: ProvisioningStore["loadIntent"];
  readonly loadRoleSendingMailboxIntent: ProvisioningStore["loadMailboxIntent"];
  readonly recordSendingDomainOrdered: ProvisioningStore["recordDomainOrdered"];
  readonly recordSendingDomainFailed: ProvisioningStore["recordDomainFailed"];
  readonly recordSendingInboxOrderFailed: ProvisioningStore["recordInboxOrderFailed"];
}

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const labelPattern = /^[a-z][a-z0-9_]{0,63}$/u;
const maximumTextLength = 2_000;
const warmupStatuses: ReadonlySet<string> = new Set(inboxWarmupStatuses);
const domainStatuses: ReadonlySet<string> = new Set(sendingDomainStatuses);

const mailboxIntentKeys = Object.freeze([
  "companyId",
  "domainName",
  "domainStatus",
  "email",
  "failureCode",
  "firstName",
  "lastName",
  "localPart",
  "mailboxId",
  "mailboxReleased",
  "mailboxWarmupStatus",
  "roleArchived",
  "roleId",
  "sendingDomainId",
]);
const intentKeys = Object.freeze([...mailboxIntentKeys, "forwardingDomain"]);
const orderKeys = Object.freeze(["providerMappingId"]);
const recordedKeys = Object.freeze(["recorded"]);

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

function readBoolean(createError: ErrorFactory, value: unknown): boolean {
  if (typeof value !== "boolean") throw createError("invalid_result");
  return value;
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

/**
 * A name column as stored. The table refuses a blank, and the use case
 * refuses one again before any provider call; the adapter passes the string
 * through so that decision is made in one place rather than reported here as
 * a malformed answer.
 */
function readName(createError: ErrorFactory, value: unknown): string {
  if (typeof value !== "string" || value.length > maximumTextLength) {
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

type IntentDomain = Omit<RoleSendingIntent, "mailboxes" | "forwardingDomain">;

function readForwardingDomain(
  createError: ErrorFactory,
  value: unknown,
): string | null {
  if (value === null) return null;
  const domain = normalizeSendingForwardingDomain(value);
  if (domain === null || domain !== value) throw createError("invalid_result");
  return domain;
}

function mapDomain(
  createError: ErrorFactory,
  row: Record<string, unknown>,
): IntentDomain {
  return Object.freeze({
    companyId: readUuid(createError, row.companyId),
    domainName: readText(createError, row.domainName),
    domainStatus: readMember<SendingDomainStatus>(
      createError,
      row.domainStatus,
      domainStatuses,
    ),
    failureCode: readNullableLabel(createError, row.failureCode),
    roleArchived: readBoolean(createError, row.roleArchived),
    roleId: readUuid(createError, row.roleId),
    sendingDomainId: readUuid(createError, row.sendingDomainId),
  });
}

function sameDomain(left: IntentDomain, right: IntentDomain): boolean {
  return (
    left.companyId === right.companyId &&
    left.domainName === right.domainName &&
    left.domainStatus === right.domainStatus &&
    left.failureCode === right.failureCode &&
    left.roleArchived === right.roleArchived &&
    left.roleId === right.roleId &&
    left.sendingDomainId === right.sendingDomainId
  );
}

const mailboxColumns = Object.freeze([
  "email",
  "firstName",
  "lastName",
  "localPart",
  "mailboxId",
  "mailboxReleased",
  "mailboxWarmupStatus",
]);

/** Null when the row carries no mailbox: every mailbox column is null together. */
function mapMailbox(
  createError: ErrorFactory,
  row: Record<string, unknown>,
): RoleSendingIntentMailbox | null {
  const nulls = mailboxColumns.filter((column) => row[column] === null);
  if (nulls.length === mailboxColumns.length) return null;
  if (nulls.length !== 0) throw createError("invalid_result");
  return Object.freeze({
    email: readText(createError, row.email),
    firstName: readName(createError, row.firstName),
    lastName: readName(createError, row.lastName),
    localPart: readText(createError, row.localPart),
    released: readBoolean(createError, row.mailboxReleased),
    sendingInboxId: readUuid(createError, row.mailboxId),
    warmupStatus: readMember<InboxWarmupStatus>(
      createError,
      row.mailboxWarmupStatus,
      warmupStatuses,
    ),
  });
}

function mapIntent(
  createError: ErrorFactory,
  rows: readonly Record<string, unknown>[],
): RoleSendingIntent | null {
  const [first] = rows;
  if (first === undefined) return null;
  const domain = mapDomain(createError, first);
  const forwardingDomain = readForwardingDomain(
    createError,
    first.forwardingDomain,
  );
  const mailboxes: RoleSendingIntentMailbox[] = [];
  for (const row of rows) {
    if (
      !sameDomain(domain, mapDomain(createError, row)) ||
      readForwardingDomain(createError, row.forwardingDomain) !==
        forwardingDomain
    ) {
      throw createError("invalid_result");
    }
    const mailbox = mapMailbox(createError, row);
    // A domain with no live mailbox is one row with the mailbox columns null;
    // a null mailbox beside a real one is not an answer the function gives.
    if (mailbox === null) {
      if (rows.length !== 1) throw createError("invalid_result");
      continue;
    }
    mailboxes.push(mailbox);
  }
  return Object.freeze({
    ...domain,
    forwardingDomain,
    mailboxes: Object.freeze(mailboxes),
  });
}

function mapMailboxIntent(
  createError: ErrorFactory,
  rows: readonly Record<string, unknown>[],
): RoleSendingMailboxIntent | null {
  const [row] = rows;
  if (row === undefined) return null;
  if (rows.length !== 1) throw createError("invalid_result");
  const mailbox = mapMailbox(createError, row);
  if (mailbox === null) throw createError("invalid_result");
  return Object.freeze({ ...mapDomain(createError, row), mailbox });
}

/**
 * The worker-only store over the provisioning functions in `private`. The
 * functions decide what is stored; this adapter refuses an input they would
 * refuse, and refuses to believe an answer it cannot verify.
 */
export function createProvisioningRepository(
  execute: ProvisioningQueryExecutor,
  createError: ErrorFactory = defaultErrorFactory,
): ProvisioningDatabaseStore {
  return Object.freeze({
    async loadRoleSendingIntent(
      query: Parameters<ProvisioningStore["loadIntent"]>[0],
    ) {
      if (!isValidRoleSendingIntentQuery(query)) {
        throw createError("invalid_input");
      }
      const rows = await runQuery(
        createError,
        () => execute`
          select
            loaded.sending_domain_id as "sendingDomainId",
            loaded.company_id as "companyId",
            loaded.role_id as "roleId",
            loaded.domain_name as "domainName",
            loaded.forwarding_domain as "forwardingDomain",
            loaded.domain_status as "domainStatus",
            loaded.failure_code as "failureCode",
            loaded.mailbox_id as "mailboxId",
            loaded.local_part as "localPart",
            loaded.email as "email",
            loaded.first_name as "firstName",
            loaded.last_name as "lastName",
            loaded.mailbox_warmup_status as "mailboxWarmupStatus",
            loaded.mailbox_released as "mailboxReleased",
            loaded.role_archived as "roleArchived"
          from private.load_role_sending_intent_with_forwarding(
            ${query.sendingDomainId}::pg_catalog.uuid
          ) as loaded
        `,
      );
      return mapIntent(createError, readRows(createError, rows, intentKeys));
    },
    async loadRoleSendingMailboxIntent(
      query: Parameters<ProvisioningStore["loadMailboxIntent"]>[0],
    ) {
      if (!isValidRoleSendingMailboxIntentQuery(query)) {
        throw createError("invalid_input");
      }
      const rows = await runQuery(
        createError,
        () => execute`
          select
            loaded.sending_domain_id as "sendingDomainId",
            loaded.company_id as "companyId",
            loaded.role_id as "roleId",
            loaded.domain_name as "domainName",
            loaded.domain_status as "domainStatus",
            loaded.failure_code as "failureCode",
            loaded.mailbox_id as "mailboxId",
            loaded.local_part as "localPart",
            loaded.email as "email",
            loaded.first_name as "firstName",
            loaded.last_name as "lastName",
            loaded.mailbox_warmup_status as "mailboxWarmupStatus",
            loaded.mailbox_released as "mailboxReleased",
            loaded.role_archived as "roleArchived"
          from private.load_role_sending_mailbox_intent(
            ${query.sendingInboxId}::pg_catalog.uuid
          ) as loaded
        `,
      );
      return mapMailboxIntent(
        createError,
        readRows(createError, rows, mailboxIntentKeys),
      );
    },
    async recordSendingDomainOrdered(
      order: Parameters<ProvisioningStore["recordDomainOrdered"]>[0],
    ) {
      if (!isValidSendingDomainOrder(order)) throw createError("invalid_input");
      const rows = await runQuery(
        createError,
        () => execute`
          select private.record_sending_domain_ordered(
            ${order.sendingDomainId}::pg_catalog.uuid,
            ${order.externalId}::pg_catalog.text
          ) as "providerMappingId"
        `,
      );
      const row = singleRow(createError, rows, orderKeys);
      return Object.freeze({
        providerMappingId: readUuid(createError, row.providerMappingId),
      });
    },
    async recordSendingDomainFailed(
      failure: Parameters<ProvisioningStore["recordDomainFailed"]>[0],
    ) {
      if (!isValidSendingDomainFailure(failure)) {
        throw createError("invalid_input");
      }
      const rows = await runQuery(
        createError,
        () => execute`
          select true as "recorded"
          from private.record_sending_domain_failed(
            ${failure.sendingDomainId}::pg_catalog.uuid,
            ${failure.failureCode}::pg_catalog.text
          ) as recorded
        `,
      );
      const row = singleRow(createError, rows, recordedKeys);
      if (row.recorded !== true) throw createError("invalid_result");
    },
    async recordSendingInboxOrderFailed(
      failure: Parameters<ProvisioningStore["recordInboxOrderFailed"]>[0],
    ) {
      if (!isValidSendingInboxOrderFailure(failure)) {
        throw createError("invalid_input");
      }
      const rows = await runQuery(
        createError,
        () => execute`
          select true as "recorded"
          from private.record_sending_inbox_order_failed(
            ${failure.sendingInboxId}::pg_catalog.uuid,
            ${failure.failureCode}::pg_catalog.text
          ) as recorded
        `,
      );
      const row = singleRow(createError, rows, recordedKeys);
      if (row.recorded !== true) throw createError("invalid_result");
    },
  });
}

/** The port the consumer takes, over a store's flat members. */
export function provisioningStoreFor(
  store: ProvisioningDatabaseStore,
): ProvisioningStore {
  const port: ProvisioningStore = {
    loadIntent: (query) => store.loadRoleSendingIntent(query),
    loadMailboxIntent: (query) => store.loadRoleSendingMailboxIntent(query),
    recordDomainFailed: (failure) => store.recordSendingDomainFailed(failure),
    recordDomainOrdered: (order) => store.recordSendingDomainOrdered(order),
    recordInboxOrderFailed: (failure) =>
      store.recordSendingInboxOrderFailed(failure),
  };
  return Object.freeze(port);
}
