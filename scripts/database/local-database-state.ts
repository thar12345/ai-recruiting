import {
  isLocalSupabaseNativePromise,
  isLocalSupabaseProxy,
  sinkRejectedLocalSupabasePromise,
} from "./local-supabase-async-boundary.js";
import { MINIMUM_RUNTIME_SCHEMA_REVISION } from "../../packages/database/src/schema-compatibility.js";
import {
  isValidMigrationVersion,
  type MigrationFile,
} from "./migration-contract.js";

const maximumCheckedMigrations = 10_000;
const maximumCheckedStatements = 100_000;
const maximumStatementLength = 16 * 1_024 * 1_024;
const maximumTotalStatementLength = 64 * 1_024 * 1_024;
const migrationNamePattern = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/u;

const inventoryFailureMessage =
  "The checked Supabase migration inventory is invalid.";
const historyFailureMessage =
  "The local Supabase migration ledger does not match checked migrations.";
const revisionsFailureMessage =
  "The local schema revisions do not match checked migrations.";
const currentRevisionFailureMessage =
  "The current local schema revision is not the latest checked migration.";
const minimumRuntimeRevisionFailureMessage =
  "The local schema compatibility floor does not match the checked release.";
const snapshotFailureMessage =
  "The local database migration snapshot is unreadable.";

export interface AppliedMigration {
  readonly name: string | null;
  readonly statements: readonly string[] | null;
  readonly version: string;
}

export interface CompatibilityRevision {
  readonly releaseSha: string | null;
  readonly revision: string;
}

export interface DatabaseMigrationState {
  readonly currentRevision: string | null;
  readonly history: readonly AppliedMigration[];
  readonly minimumRuntimeRevision: string | null;
  readonly revisions: readonly CompatibilityRevision[];
}

interface CheckedMigration {
  readonly name: string;
  readonly statements: readonly string[];
  readonly version: string;
}

type CapturedData =
  | { readonly state: "missing" | "unavailable" }
  | { readonly state: "value"; readonly value: unknown };

export class LocalDatabaseStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocalDatabaseStateError";
  }
}

function fail(message: string): never {
  throw new LocalDatabaseStateError(message);
}

function isRecord(value: unknown): value is object {
  try {
    if (
      typeof value !== "object" ||
      value === null ||
      Array.isArray(value) ||
      isLocalSupabaseProxy(value)
    ) {
      return false;
    }
    const promise = isLocalSupabaseNativePromise(value);
    if (promise) sinkRejectedLocalSupabasePromise(value);
    return !promise;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return false;
  }
}

function ownData(value: object, property: string): CapturedData {
  if (isLocalSupabaseProxy(value)) return { state: "unavailable" };
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, property);
    if (descriptor === undefined) return { state: "missing" };
    if (!Object.hasOwn(descriptor, "value")) return { state: "unavailable" };
    sinkRejectedLocalSupabasePromise(descriptor.value);
    return { state: "value", value: descriptor.value };
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return { state: "unavailable" };
  }
}

function dataValue(value: object, property: string): unknown | undefined {
  const captured = ownData(value, property);
  return captured.state === "value" ? captured.value : undefined;
}

function arrayLength(value: unknown, maximum: number): number | null {
  try {
    sinkRejectedLocalSupabasePromise(value);
    if (isLocalSupabaseProxy(value) || !Array.isArray(value)) return null;
    const captured = ownData(value, "length");
    const length = captured.state === "value" ? captured.value : undefined;
    return typeof length === "number" &&
      Number.isSafeInteger(length) &&
      length >= 0 &&
      length <= maximum
      ? length
      : null;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

function arrayElement(value: readonly unknown[], index: number): CapturedData {
  return ownData(value, String(index));
}

function checkedMigrations(
  value: readonly MigrationFile[],
): readonly CheckedMigration[] {
  const count = arrayLength(value, maximumCheckedMigrations);
  if (count === null || count === 0) fail(inventoryFailureMessage);

  const captured: CheckedMigration[] = [];
  let previousVersion: string | undefined;
  let statementCount = 0;
  let statementLength = 0;
  for (let index = 0; index < count; index += 1) {
    const migrationEntry = arrayElement(value, index);
    const migration =
      migrationEntry.state === "value" ? migrationEntry.value : undefined;
    if (!isRecord(migration)) fail(inventoryFailureMessage);

    const filename = dataValue(migration, "filename");
    const name = dataValue(migration, "name");
    const statements = dataValue(migration, "statements");
    const version = dataValue(migration, "version");
    if (
      typeof filename !== "string" ||
      typeof name !== "string" ||
      name.length < 1 ||
      name.length > 100 ||
      !migrationNamePattern.test(name) ||
      typeof version !== "string" ||
      version.length !== 14 ||
      !isValidMigrationVersion(version) ||
      filename !== `${version}_${name}.sql` ||
      (previousVersion !== undefined && version <= previousVersion)
    ) {
      fail(inventoryFailureMessage);
    }

    const migrationStatementCount = arrayLength(
      statements,
      maximumCheckedStatements - statementCount,
    );
    if (migrationStatementCount === null || migrationStatementCount === 0) {
      fail(inventoryFailureMessage);
    }
    const checkedStatements = statements as readonly unknown[];
    const ownedStatements: string[] = [];
    for (
      let statementIndex = 0;
      statementIndex < migrationStatementCount;
      statementIndex += 1
    ) {
      const statementEntry = arrayElement(checkedStatements, statementIndex);
      const statement =
        statementEntry.state === "value" ? statementEntry.value : undefined;
      if (
        typeof statement !== "string" ||
        statement.length === 0 ||
        statement.length > maximumStatementLength ||
        statement.trim().length === 0 ||
        statement.includes("\0") ||
        statementLength > maximumTotalStatementLength - statement.length
      ) {
        fail(inventoryFailureMessage);
      }
      statementLength += statement.length;
      ownedStatements.push(statement);
    }
    statementCount += migrationStatementCount;
    previousVersion = version;
    captured.push(
      Object.freeze({
        name,
        statements: Object.freeze(ownedStatements),
        version,
      }),
    );
  }
  return Object.freeze(captured);
}

function exactArray(
  value: unknown,
  expectedLength: number,
): readonly unknown[] | null {
  return arrayLength(value, expectedLength) === expectedLength
    ? (value as readonly unknown[])
    : null;
}

function verifyHistory(
  migrations: readonly CheckedMigration[],
  value: unknown,
): void {
  const history = exactArray(value, migrations.length);
  if (history === null) fail(historyFailureMessage);

  for (const [index, migration] of migrations.entries()) {
    const rowEntry = arrayElement(history, index);
    const row = rowEntry.state === "value" ? rowEntry.value : undefined;
    if (!isRecord(row)) fail(historyFailureMessage);
    const name = dataValue(row, "name");
    const statements = dataValue(row, "statements");
    const version = dataValue(row, "version");
    if (name !== migration.name || version !== migration.version) {
      fail(historyFailureMessage);
    }

    const appliedStatements = exactArray(
      statements,
      migration.statements.length,
    );
    if (appliedStatements === null) fail(historyFailureMessage);
    for (const [statementIndex, expected] of migration.statements.entries()) {
      const statementEntry = arrayElement(appliedStatements, statementIndex);
      const statement =
        statementEntry.state === "value" ? statementEntry.value : undefined;
      if (
        typeof statement !== "string" ||
        statement.length !== expected.length ||
        statement !== expected
      ) {
        fail(historyFailureMessage);
      }
    }
  }
}

function verifyRevisions(
  migrations: readonly CheckedMigration[],
  value: unknown,
): void {
  const revisions = exactArray(value, migrations.length);
  if (revisions === null) fail(revisionsFailureMessage);

  for (const [index, migration] of migrations.entries()) {
    const rowEntry = arrayElement(revisions, index);
    const row = rowEntry.state === "value" ? rowEntry.value : undefined;
    if (
      !isRecord(row) ||
      dataValue(row, "revision") !== migration.version ||
      dataValue(row, "releaseSha") !== null
    ) {
      fail(revisionsFailureMessage);
    }
  }
}

/**
 * Prove exact local alignment between checked SQL migrations, the Supabase
 * migration ledger, the protected compatibility ledger, and its current
 * revision projection.
 *
 * The snapshot reader must capture all three database projections inside one
 * repeatable-read, read-only transaction. This pure boundary performs no I/O
 * and never normalizes, sorts, or rewrites database values.
 */
export function verifyLocalDatabaseState(
  migrations: readonly MigrationFile[],
  snapshot: unknown,
): void {
  const expected = checkedMigrations(migrations);
  if (!isRecord(snapshot)) fail(snapshotFailureMessage);
  const history = ownData(snapshot, "history");
  const revisions = ownData(snapshot, "revisions");
  const currentRevision = ownData(snapshot, "currentRevision");
  const minimumRuntimeRevision = ownData(snapshot, "minimumRuntimeRevision");
  if (
    history.state !== "value" ||
    revisions.state !== "value" ||
    currentRevision.state !== "value" ||
    minimumRuntimeRevision.state !== "value"
  ) {
    fail(snapshotFailureMessage);
  }

  verifyHistory(expected, history.value);
  verifyRevisions(expected, revisions.value);
  if (currentRevision.value !== expected.at(-1)?.version) {
    fail(currentRevisionFailureMessage);
  }
  if (minimumRuntimeRevision.value !== MINIMUM_RUNTIME_SCHEMA_REVISION) {
    fail(minimumRuntimeRevisionFailureMessage);
  }
}
