import { Buffer } from "node:buffer";

import {
  freezeLocalSupabaseAsyncResult,
  isLocalSupabaseNativePromise,
  isLocalSupabaseProxy,
  observeLocalSupabaseAsyncValue,
  sinkRejectedLocalSupabasePromise,
} from "./local-supabase-async-boundary.js";
import type {
  AppliedMigration,
  CompatibilityRevision,
  DatabaseMigrationState,
} from "./local-database-state.js";

const maximumMigrations = 10_000;
const maximumStatements = 100_000;
const maximumStatementUnits = 16 * 1_024 * 1_024;
const maximumTotalStatementUnits = 64 * 1_024 * 1_024;
const maximumStatementBytes = 16 * 1_024 * 1_024;
// The verifier permits 64 Mi UTF-16 code units. Valid PostgreSQL UTF-8 can
// require three bytes for one JavaScript code unit, so the byte-side guard
// must allow the full verifier contract without becoming unbounded.
const maximumTotalStatementBytes = 192 * 1_024 * 1_024;
const maximumMigrationVersionBytes = 14;
const maximumMigrationNameBytes = 100;
const maximumNumericTextLength = 32;

const stateReadFailureMessage =
  "The local database migration state could not be read.";
const historyReadFailureMessage =
  "The local Supabase migration ledger is unreadable.";
const revisionsReadFailureMessage =
  "The local schema compatibility revisions are unreadable.";
const currentSchemaStateReadFailureMessage =
  "The current local schema compatibility state is unreadable.";
const transactionCloseFailureMessage =
  "The local database verification transaction could not be closed.";
const connectionCloseFailureMessage =
  "The local database verification connection could not be closed.";

const beginTransactionSql =
  "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY";
const statementTimeoutSql = "SET LOCAL statement_timeout = '30s'";
const lockTimeoutSql = "SET LOCAL lock_timeout = '1s'";
const idleTransactionTimeoutSql =
  "SET LOCAL idle_in_transaction_session_timeout = '30s'";
const emptySearchPathSql = "SET LOCAL search_path = ''";
const migrationOwnerRoleSql = "SET LOCAL ROLE provena_migrator";
const rollbackSql = "ROLLBACK";

const historyShapeSql = `
with ledger as materialized (
  select migration.version, migration.name, migration.statements
  from supabase_migrations.schema_migrations as migration
  limit 10001
)
select
  pg_catalog.count(*)::text as migration_count,
  coalesce(
    pg_catalog.sum(
      pg_catalog.cardinality(ledger.statements)::pg_catalog.numeric
    ),
    0::pg_catalog.numeric
  )::text as statement_count,
  coalesce(
    pg_catalog.max(pg_catalog.octet_length(ledger.version)),
    0
  )::text as maximum_version_bytes,
  coalesce(
    pg_catalog.max(pg_catalog.octet_length(ledger.name)),
    0
  )::text as maximum_name_bytes,
  pg_catalog.count(*) filter (
    where ledger.statements is not null
      and (
        pg_catalog.array_ndims(ledger.statements) <> 1
        or pg_catalog.array_ndims(ledger.statements) is null
        or pg_catalog.array_lower(ledger.statements, 1) <> 1
      )
  )::text as invalid_statement_array_count
from ledger
`.trim();

const historyByteBoundsSql = `
with ledger as materialized (
  select migration.statements
  from supabase_migrations.schema_migrations as migration
  limit 10001
), statement_values as materialized (
  select statement.value
  from ledger
  cross join lateral pg_catalog.unnest(ledger.statements) as statement(value)
)
select
  pg_catalog.count(*)::text as statement_count,
  coalesce(
    pg_catalog.max(pg_catalog.octet_length(statement_values.value)),
    0
  )::text as maximum_statement_bytes,
  coalesce(
    pg_catalog.sum(
      pg_catalog.octet_length(statement_values.value)::pg_catalog.numeric
    ),
    0::pg_catalog.numeric
  )::text as total_statement_bytes,
  pg_catalog.count(*) filter (
    where statement_values.value is null
  )::text as null_statement_count
from statement_values
`.trim();

const historySql = `
select migration.version, migration.name, migration.statements
from supabase_migrations.schema_migrations as migration
order by migration.version collate pg_catalog."C" asc
limit 10001
`.trim();

const revisionBoundsSql = `
with ledger as materialized (
  select revision.revision
  from app.schema_revisions as revision
  limit 10001
)
select
  pg_catalog.count(*)::text as revision_count,
  coalesce(
    pg_catalog.max(pg_catalog.octet_length(ledger.revision)),
    0
  )::text as maximum_revision_bytes
from ledger
`.trim();

const revisionsSql = `
select
  revision.revision,
  revision.release_sha is null as release_sha_is_null
from app.schema_revisions as revision
order by revision.revision collate pg_catalog."C" asc
limit 10001
`.trim();

const currentSchemaStateSql = `
with current_state as materialized (
  select state.current_revision, state.minimum_runtime_revision
  from private.current_schema_state() as state
)
select current_state.current_revision, current_state.minimum_runtime_revision
from current_state
where (
    current_state.current_revision is null
    or pg_catalog.octet_length(current_state.current_revision) <= 14
  )
  and (
    current_state.minimum_runtime_revision is null
    or pg_catalog.octet_length(current_state.minimum_runtime_revision) <= 14
  )
`.trim();

export interface LocalDatabaseStateQueryResult {
  readonly command: string;
  readonly rowCount: number | null;
  readonly rows: readonly unknown[];
}

/**
 * A deliberately narrow adapter over a direct local PostgreSQL connection.
 * Methods must be own data properties and receiver-independent. The concrete
 * adapter must normalize successful connect/end operations to exact `true`
 * and preserve PostgreSQL command tags and row counts. It is added only when
 * the locked local lifecycle activates this reader, so this module cannot
 * discover or connect to an arbitrary endpoint. Only declared own data fields
 * and bounded numeric array entries are observed; adapters retain ownership of
 * every unrelated value.
 */
export interface LocalDatabaseStateClient {
  readonly connect: () => Promise<true>;
  readonly end: () => Promise<true>;
  readonly query: (text: string) => Promise<LocalDatabaseStateQueryResult>;
}

interface CapturedClient {
  readonly connect: () => unknown;
  readonly end: () => unknown;
  readonly query: (text: string) => unknown;
}

type CapturedData =
  | { readonly state: "missing" | "unavailable" }
  | { readonly state: "value"; readonly value: unknown };

type OperationResult =
  | { readonly state: "failed" }
  | { readonly state: "fulfilled"; readonly value: unknown };

interface HistoryShape {
  readonly migrationCount: number;
  readonly statementCount: number;
}

interface HistoryBounds extends HistoryShape {
  readonly totalStatementBytes: number;
}

interface RevisionBounds {
  readonly revisionCount: number;
}

interface CapturedHistoryRow {
  readonly name: unknown;
  readonly statements: readonly unknown[] | null;
  readonly version: unknown;
}

interface CapturedRevisionRow {
  readonly releaseShaIsNull: unknown;
  readonly revision: unknown;
}

interface CaptureResult<Value> {
  readonly valid: boolean;
  readonly values: Value[];
}

export class LocalDatabaseStateReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocalDatabaseStateReadError";
  }
}

function failure(message: string): LocalDatabaseStateReadError {
  return new LocalDatabaseStateReadError(message);
}

function ownData(value: object, property: string): CapturedData {
  if (isLocalSupabaseProxy(value)) return { state: "unavailable" };
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, property);
    if (descriptor === undefined) return { state: "missing" };
    if (!Object.hasOwn(descriptor, "value")) {
      return { state: "unavailable" };
    }
    sinkRejectedLocalSupabasePromise(descriptor.value);
    return { state: "value", value: descriptor.value };
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return { state: "unavailable" };
  }
}

function isRecord(value: unknown): value is object {
  try {
    sinkRejectedLocalSupabasePromise(value);
    return (
      typeof value === "object" &&
      value !== null &&
      !isLocalSupabaseProxy(value) &&
      !Array.isArray(value) &&
      !isLocalSupabaseNativePromise(value)
    );
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return false;
  }
}

function arrayLength(value: unknown, maximum: number): number | null {
  try {
    sinkRejectedLocalSupabasePromise(value);
    if (isLocalSupabaseProxy(value) || !Array.isArray(value)) return null;
    const length = ownData(value, "length");
    const count =
      length.state === "value" &&
      typeof length.value === "number" &&
      Number.isSafeInteger(length.value) &&
      length.value >= 0 &&
      length.value <= maximum
        ? length.value
        : null;
    return count;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

function arrayElement(value: readonly unknown[], index: number): CapturedData {
  return ownData(value, String(index));
}

function captureArrayValues(
  value: readonly unknown[],
  count: number,
): CaptureResult<unknown> {
  const captured: unknown[] = [];
  let valid = true;
  for (let index = 0; index < count; index += 1) {
    const entry = arrayElement(value, index);
    if (entry.state !== "value") {
      valid = false;
      captured.push(undefined);
    } else {
      captured.push(entry.value);
    }
  }
  return { valid, values: captured };
}

function captureRequiredFields(
  value: unknown,
  properties: readonly string[],
): CaptureResult<unknown> {
  const captured: unknown[] = [];
  const record = isRecord(value);
  let valid = record;
  for (let index = 0; index < properties.length; index += 1) {
    const property = properties[index];
    const field =
      record && property !== undefined
        ? ownData(value, property)
        : ({ state: "unavailable" } as const);
    if (field.state !== "value") {
      valid = false;
      captured.push(undefined);
    } else {
      captured.push(field.value);
    }
  }
  return { valid, values: captured };
}

function captureHistoryRows(
  rows: readonly unknown[],
): CaptureResult<CapturedHistoryRow> {
  const captured: CapturedHistoryRow[] = [];
  let capturedStatementCount = 0;
  let valid = true;

  for (let index = 0; index < rows.length; index += 1) {
    const fields = captureRequiredFields(rows[index], [
      "version",
      "name",
      "statements",
    ]);
    const version = fields.values[0];
    const name = fields.values[1];
    const suppliedStatements = fields.values[2];
    valid = fields.valid && valid;

    let statements: readonly unknown[] | null = null;
    if (suppliedStatements !== null) {
      const count = arrayLength(suppliedStatements, maximumStatements);
      if (count === null) {
        valid = false;
      } else {
        const remaining = maximumStatements - capturedStatementCount;
        const captureCount = Math.min(count, remaining);
        const capturedStatements = captureArrayValues(
          suppliedStatements as readonly unknown[],
          captureCount,
        );
        capturedStatementCount += captureCount;
        valid = capturedStatements.valid && count === captureCount && valid;
        statements = capturedStatements.values;
      }
    }

    captured.push(Object.freeze({ name, statements, version }));
  }

  return { valid, values: captured };
}

function captureRevisionRows(
  rows: readonly unknown[],
): CaptureResult<CapturedRevisionRow> {
  const captured: CapturedRevisionRow[] = [];
  let valid = true;

  for (let index = 0; index < rows.length; index += 1) {
    const fields = captureRequiredFields(rows[index], [
      "revision",
      "release_sha_is_null",
    ]);
    valid = fields.valid && valid;
    captured.push(
      Object.freeze({
        releaseShaIsNull: fields.values[1],
        revision: fields.values[0],
      }),
    );
  }

  return { valid, values: captured };
}

function dataValue(value: object, property: string): unknown | undefined {
  const captured = ownData(value, property);
  return captured.state === "value" ? captured.value : undefined;
}

function captureClient(value: LocalDatabaseStateClient): CapturedClient | null {
  if (!isRecord(value)) return null;
  const suppliedConnect = ownData(value, "connect");
  const suppliedEnd = ownData(value, "end");
  const suppliedQuery = ownData(value, "query");
  const connect =
    suppliedConnect.state === "value" ? suppliedConnect.value : undefined;
  const end = suppliedEnd.state === "value" ? suppliedEnd.value : undefined;
  const query =
    suppliedQuery.state === "value" ? suppliedQuery.value : undefined;
  if (
    typeof connect !== "function" ||
    typeof end !== "function" ||
    typeof query !== "function" ||
    isLocalSupabaseProxy(connect) ||
    isLocalSupabaseProxy(end) ||
    isLocalSupabaseProxy(query)
  ) {
    return null;
  }

  const receiver = Object.freeze(Object.create(null) as object);
  return Object.freeze({
    connect: (): unknown => Reflect.apply(connect, receiver, []),
    end: (): unknown => Reflect.apply(end, receiver, []),
    query: (text: string): unknown => Reflect.apply(query, receiver, [text]),
  });
}

async function runOperation(
  operation: () => unknown,
): Promise<OperationResult> {
  let supplied: unknown;
  try {
    supplied = operation();
    sinkRejectedLocalSupabasePromise(supplied);
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return freezeLocalSupabaseAsyncResult({ state: "failed" });
  }

  const observation = await observeLocalSupabaseAsyncValue(supplied);
  if (observation.state !== "fulfilled") {
    if (observation.state === "rejected") {
      sinkRejectedLocalSupabasePromise(observation.reason);
    }
    return freezeLocalSupabaseAsyncResult({ state: "failed" });
  }
  sinkRejectedLocalSupabasePromise(observation.value);
  return freezeLocalSupabaseAsyncResult({
    state: "fulfilled",
    value: observation.value,
  });
}

async function queryRows(
  client: CapturedClient,
  sql: string,
  maximumRows: number,
  message: string,
): Promise<readonly unknown[]> {
  const operation = await runOperation(() => client.query(sql));
  if (operation.state !== "fulfilled" || !isRecord(operation.value)) {
    throw failure(message);
  }
  const command = dataValue(operation.value, "command");
  const rowCount = dataValue(operation.value, "rowCount");
  const rows = dataValue(operation.value, "rows");
  const count = arrayLength(rows, maximumRows);
  const captured =
    count === null
      ? null
      : captureArrayValues(rows as readonly unknown[], count);
  if (
    command !== "SELECT" ||
    typeof rowCount !== "number" ||
    !Number.isSafeInteger(rowCount) ||
    rowCount < 0 ||
    count === null ||
    rowCount !== count ||
    captured === null ||
    !captured.valid
  ) {
    throw failure(message);
  }

  return freezeLocalSupabaseAsyncResult(captured.values);
}

async function runControlQuery(
  client: CapturedClient,
  sql: string,
  expectedCommand: "BEGIN" | "ROLLBACK" | "SET",
): Promise<boolean> {
  const operation = await runOperation(() => client.query(sql));
  if (operation.state !== "fulfilled" || !isRecord(operation.value)) {
    return false;
  }
  const command = dataValue(operation.value, "command");
  const rowCount = dataValue(operation.value, "rowCount");
  const rows = dataValue(operation.value, "rows");
  return (
    command === expectedCommand &&
    rowCount === null &&
    arrayLength(rows, 0) === 0
  );
}

function boundedDecimal(value: unknown, maximum: number): number | null {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > maximumNumericTextLength ||
    !/^(?:0|[1-9][0-9]*)$/u.test(value)
  ) {
    return null;
  }
  try {
    const parsed = BigInt(value);
    return parsed <= BigInt(maximum) ? Number(parsed) : null;
  } catch {
    return null;
  }
}

function singleRecordRow(rows: readonly unknown[], message: string): object {
  const row = rows.length === 1 ? rows[0] : undefined;
  if (!isRecord(row)) throw failure(message);
  return row;
}

async function readHistoryShape(client: CapturedClient): Promise<HistoryShape> {
  const row = singleRecordRow(
    await queryRows(client, historyShapeSql, 1, historyReadFailureMessage),
    historyReadFailureMessage,
  );
  const migrationCount = boundedDecimal(
    dataValue(row, "migration_count"),
    maximumMigrations,
  );
  const statementCount = boundedDecimal(
    dataValue(row, "statement_count"),
    maximumStatements,
  );
  const maximumVersionBytes = boundedDecimal(
    dataValue(row, "maximum_version_bytes"),
    maximumMigrationVersionBytes,
  );
  const maximumNameBytes = boundedDecimal(
    dataValue(row, "maximum_name_bytes"),
    maximumMigrationNameBytes,
  );
  const invalidStatementArrayCount = boundedDecimal(
    dataValue(row, "invalid_statement_array_count"),
    0,
  );
  if (
    migrationCount === null ||
    statementCount === null ||
    maximumVersionBytes === null ||
    maximumNameBytes === null ||
    invalidStatementArrayCount === null
  ) {
    throw failure(historyReadFailureMessage);
  }
  return freezeLocalSupabaseAsyncResult({
    migrationCount,
    statementCount,
  });
}

async function readHistoryBounds(
  client: CapturedClient,
  shape: HistoryShape,
): Promise<HistoryBounds> {
  const row = singleRecordRow(
    await queryRows(client, historyByteBoundsSql, 1, historyReadFailureMessage),
    historyReadFailureMessage,
  );
  const statementCount = boundedDecimal(
    dataValue(row, "statement_count"),
    maximumStatements,
  );
  const largestStatement = boundedDecimal(
    dataValue(row, "maximum_statement_bytes"),
    maximumStatementBytes,
  );
  const totalStatementBytes = boundedDecimal(
    dataValue(row, "total_statement_bytes"),
    maximumTotalStatementBytes,
  );
  const nullStatementCount = boundedDecimal(
    dataValue(row, "null_statement_count"),
    0,
  );
  if (
    statementCount === null ||
    statementCount !== shape.statementCount ||
    largestStatement === null ||
    totalStatementBytes === null ||
    nullStatementCount === null
  ) {
    throw failure(historyReadFailureMessage);
  }
  return freezeLocalSupabaseAsyncResult({
    migrationCount: shape.migrationCount,
    statementCount,
    totalStatementBytes,
  });
}

function utf8Bytes(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

async function readHistory(
  client: CapturedClient,
  bounds: HistoryBounds,
): Promise<readonly AppliedMigration[]> {
  const rows = await queryRows(
    client,
    historySql,
    maximumMigrations,
    historyReadFailureMessage,
  );
  const capturedRows = captureHistoryRows(rows);
  if (!capturedRows.valid || rows.length !== bounds.migrationCount) {
    throw failure(historyReadFailureMessage);
  }

  const history: AppliedMigration[] = [];
  let statementCount = 0;
  let statementBytes = 0;
  let statementUnits = 0;
  for (let index = 0; index < capturedRows.values.length; index += 1) {
    const suppliedRow = capturedRows.values[index]!;
    const { name, statements: suppliedStatements, version } = suppliedRow;
    if (
      typeof version !== "string" ||
      version.length > maximumMigrationVersionBytes ||
      utf8Bytes(version) > maximumMigrationVersionBytes ||
      (typeof name !== "string" && name !== null) ||
      (typeof name === "string" &&
        (name.length > maximumMigrationNameBytes ||
          utf8Bytes(name) > maximumMigrationNameBytes))
    ) {
      throw failure(historyReadFailureMessage);
    }

    let statements: readonly string[] | null = null;
    if (suppliedStatements !== null) {
      const capturedStatements: string[] = [];
      for (
        let statementIndex = 0;
        statementIndex < suppliedStatements.length;
        statementIndex += 1
      ) {
        const statement = suppliedStatements[statementIndex];
        if (typeof statement !== "string") {
          throw failure(historyReadFailureMessage);
        }
        if (
          statement.length > maximumStatementUnits ||
          statementUnits > maximumTotalStatementUnits - statement.length
        ) {
          throw failure(historyReadFailureMessage);
        }
        const bytes = utf8Bytes(statement);
        if (
          bytes > maximumStatementBytes ||
          statementBytes > maximumTotalStatementBytes - bytes
        ) {
          throw failure(historyReadFailureMessage);
        }
        statementUnits += statement.length;
        statementBytes += bytes;
        statementCount += 1;
        capturedStatements.push(statement);
      }
      statements = Object.freeze(capturedStatements);
    }

    history.push(
      Object.freeze({
        name,
        statements,
        version,
      }),
    );
  }
  if (
    statementCount !== bounds.statementCount ||
    statementBytes !== bounds.totalStatementBytes
  ) {
    throw failure(historyReadFailureMessage);
  }
  return freezeLocalSupabaseAsyncResult(history);
}

async function readRevisionBounds(
  client: CapturedClient,
): Promise<RevisionBounds> {
  const row = singleRecordRow(
    await queryRows(client, revisionBoundsSql, 1, revisionsReadFailureMessage),
    revisionsReadFailureMessage,
  );
  const revisionCount = boundedDecimal(
    dataValue(row, "revision_count"),
    maximumMigrations,
  );
  const maximumRevisionBytes = boundedDecimal(
    dataValue(row, "maximum_revision_bytes"),
    maximumMigrationVersionBytes,
  );
  if (revisionCount === null || maximumRevisionBytes === null) {
    throw failure(revisionsReadFailureMessage);
  }
  return freezeLocalSupabaseAsyncResult({ revisionCount });
}

async function readRevisions(
  client: CapturedClient,
  bounds: RevisionBounds,
): Promise<readonly CompatibilityRevision[]> {
  const rows = await queryRows(
    client,
    revisionsSql,
    maximumMigrations,
    revisionsReadFailureMessage,
  );
  const capturedRows = captureRevisionRows(rows);
  if (!capturedRows.valid || rows.length !== bounds.revisionCount) {
    throw failure(revisionsReadFailureMessage);
  }

  const revisions: CompatibilityRevision[] = [];
  for (let index = 0; index < capturedRows.values.length; index += 1) {
    const { releaseShaIsNull, revision } = capturedRows.values[index]!;
    if (
      typeof revision !== "string" ||
      revision.length > maximumMigrationVersionBytes ||
      utf8Bytes(revision) > maximumMigrationVersionBytes ||
      releaseShaIsNull !== true
    ) {
      throw failure(revisionsReadFailureMessage);
    }
    revisions.push(Object.freeze({ releaseSha: null, revision }));
  }
  return freezeLocalSupabaseAsyncResult(revisions);
}

async function readCurrentSchemaState(client: CapturedClient): Promise<{
  readonly currentRevision: string | null;
  readonly minimumRuntimeRevision: string | null;
}> {
  const row = singleRecordRow(
    await queryRows(
      client,
      currentSchemaStateSql,
      1,
      currentSchemaStateReadFailureMessage,
    ),
    currentSchemaStateReadFailureMessage,
  );
  const currentRevision = dataValue(row, "current_revision");
  const minimumRuntimeRevision = dataValue(row, "minimum_runtime_revision");
  if (
    (typeof currentRevision !== "string" && currentRevision !== null) ||
    (typeof currentRevision === "string" &&
      (currentRevision.length > maximumMigrationVersionBytes ||
        utf8Bytes(currentRevision) > maximumMigrationVersionBytes)) ||
    (typeof minimumRuntimeRevision !== "string" &&
      minimumRuntimeRevision !== null) ||
    (typeof minimumRuntimeRevision === "string" &&
      (minimumRuntimeRevision.length > maximumMigrationVersionBytes ||
        utf8Bytes(minimumRuntimeRevision) > maximumMigrationVersionBytes))
  ) {
    throw failure(currentSchemaStateReadFailureMessage);
  }
  return freezeLocalSupabaseAsyncResult({
    currentRevision,
    minimumRuntimeRevision,
  });
}

function fixedReadFailure(caught: unknown): LocalDatabaseStateReadError {
  sinkRejectedLocalSupabasePromise(caught);
  return !isLocalSupabaseProxy(caught) &&
    caught instanceof LocalDatabaseStateReadError
    ? caught
    : failure(stateReadFailureMessage);
}

/**
 * Capture the migration ledger, compatibility ledger, and current revision in
 * one repeatable-read, read-only snapshot. The Supabase-owned ledger is read
 * through the already-vetted direct local connection before the transaction
 * assumes `provena_migrator` for Provena-owned projections.
 *
 * This capability performs no endpoint discovery, lifecycle activation,
 * schema mutation, migration, or product work. Callers must subsequently pass
 * the returned snapshot to `verifyLocalDatabaseState`.
 */
export async function readLocalDatabaseState(
  suppliedClient: LocalDatabaseStateClient,
): Promise<DatabaseMigrationState> {
  sinkRejectedLocalSupabasePromise(suppliedClient);
  const client = captureClient(suppliedClient);
  if (client === null) throw failure(stateReadFailureMessage);

  let transactionOpen = false;
  let state: DatabaseMigrationState | undefined;
  let readFailure: LocalDatabaseStateReadError | undefined;

  try {
    const connected = await runOperation(client.connect);
    if (connected.state !== "fulfilled" || connected.value !== true) {
      throw failure(stateReadFailureMessage);
    }

    // A rejected driver result cannot prove that PostgreSQL did not execute
    // BEGIN, so cleanup becomes mandatory before the attempt is made.
    transactionOpen = true;
    if (!(await runControlQuery(client, beginTransactionSql, "BEGIN"))) {
      throw failure(stateReadFailureMessage);
    }

    for (const sql of [
      statementTimeoutSql,
      lockTimeoutSql,
      idleTransactionTimeoutSql,
      emptySearchPathSql,
    ]) {
      if (!(await runControlQuery(client, sql, "SET"))) {
        throw failure(stateReadFailureMessage);
      }
    }

    const historyShape = await readHistoryShape(client);
    const historyBounds = await readHistoryBounds(client, historyShape);
    const history = await readHistory(client, historyBounds);

    if (!(await runControlQuery(client, migrationOwnerRoleSql, "SET"))) {
      throw failure(stateReadFailureMessage);
    }

    const revisionBounds = await readRevisionBounds(client);
    const revisions = await readRevisions(client, revisionBounds);
    const { currentRevision, minimumRuntimeRevision } =
      await readCurrentSchemaState(client);
    state = freezeLocalSupabaseAsyncResult({
      currentRevision,
      history,
      minimumRuntimeRevision,
      revisions,
    });
  } catch (caught) {
    readFailure = fixedReadFailure(caught);
  }

  if (transactionOpen) {
    if (!(await runControlQuery(client, rollbackSql, "ROLLBACK"))) {
      readFailure = failure(transactionCloseFailureMessage);
    }
  }

  const ended = await runOperation(client.end);
  if (ended.state !== "fulfilled" || ended.value !== true) {
    readFailure = failure(connectionCloseFailureMessage);
  }

  if (readFailure !== undefined || state === undefined) {
    throw readFailure ?? failure(stateReadFailureMessage);
  }
  return state;
}
