import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import test from "node:test";

import {
  type LocalDatabaseStateClient,
  type LocalDatabaseStateQueryResult,
  LocalDatabaseStateReadError,
  readLocalDatabaseState,
} from "./local-database-state-reader.js";
import { verifyLocalDatabaseState } from "./local-database-state.js";
import type { MigrationFile } from "./migration-contract.js";
import { MINIMUM_RUNTIME_SCHEMA_REVISION } from "../../packages/database/src/schema-compatibility.js";

const version: string = MINIMUM_RUNTIME_SCHEMA_REVISION;
const minimumRuntimeVersion: string = MINIMUM_RUNTIME_SCHEMA_REVISION;
const name = "fence_role_brain_diff_workers";
const statements = ["select 1", "select 'é'"] as const;
const plantedSecret = "planted-sensitive-database-value";

interface HistoryRow {
  readonly name: unknown;
  readonly statements: unknown;
  readonly version: unknown;
}

interface RevisionRow {
  readonly release_sha_is_null: unknown;
  readonly revision: unknown;
}

interface FixtureState {
  readonly currentRevision: unknown;
  readonly history: readonly unknown[];
  readonly minimumRuntimeRevision: unknown;
  readonly revisions: readonly unknown[];
}

interface ClientOptions {
  readonly connect?: () => unknown;
  readonly end?: () => unknown;
  readonly query?: (
    sql: string,
    defaultResult: LocalDatabaseStateQueryResult,
  ) => unknown;
}

interface ClientFixture {
  readonly calls: string[];
  readonly client: LocalDatabaseStateClient;
}

const validState: FixtureState = {
  currentRevision: version,
  history: [{ name, statements: [...statements], version }],
  minimumRuntimeRevision: minimumRuntimeVersion,
  revisions: [{ release_sha_is_null: true, revision: version }],
};

const migration: MigrationFile = {
  filename: `${version}_${name}.sql`,
  name,
  statements,
  version,
};

function bytes(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

function maximum(values: readonly number[]): number {
  return values.length === 0 ? 0 : Math.max(...values);
}

function historyBounds(rows: readonly unknown[]): object {
  const captured = rows as readonly HistoryRow[];
  const rowStatements = captured.flatMap((row) =>
    Array.isArray(row.statements) ? (row.statements as unknown[]) : [],
  );
  const textStatements = rowStatements.filter(
    (statement): statement is string => typeof statement === "string",
  );
  return {
    invalid_statement_array_count: "0",
    maximum_name_bytes: String(
      maximum(
        captured.map((row) =>
          typeof row.name === "string" ? bytes(row.name) : 0,
        ),
      ),
    ),
    maximum_statement_bytes: String(
      maximum(textStatements.map((statement) => bytes(statement))),
    ),
    maximum_version_bytes: String(
      maximum(
        captured.map((row) =>
          typeof row.version === "string" ? bytes(row.version) : 0,
        ),
      ),
    ),
    migration_count: String(rows.length),
    null_statement_count: "0",
    statement_count: String(rowStatements.length),
    total_statement_bytes: String(
      textStatements.reduce((total, statement) => total + bytes(statement), 0),
    ),
  };
}

function revisionBounds(rows: readonly unknown[]): object {
  const captured = rows as readonly RevisionRow[];
  return {
    maximum_revision_bytes: String(
      maximum(
        captured.map((row) =>
          typeof row.revision === "string" ? bytes(row.revision) : 0,
        ),
      ),
    ),
    revision_count: String(rows.length),
  };
}

function selectResult(rows: readonly unknown[]): LocalDatabaseStateQueryResult {
  return { command: "SELECT", rowCount: rows.length, rows };
}

function claimedSelectResult(rows: unknown, rowCount: number): object {
  return { command: "SELECT", rowCount, rows };
}

function controlResult(
  command: "BEGIN" | "ROLLBACK" | "SET",
): LocalDatabaseStateQueryResult {
  return { command, rowCount: null, rows: [] };
}

function defaultQueryResult(
  sql: string,
  state: FixtureState,
): LocalDatabaseStateQueryResult {
  if (sql.includes("null_statement_count")) {
    return selectResult([historyBounds(state.history)]);
  }
  if (sql.includes("migration_count")) {
    return selectResult([historyBounds(state.history)]);
  }
  if (sql.includes("supabase_migrations.schema_migrations")) {
    return selectResult(state.history);
  }
  if (sql.includes("revision_count")) {
    return selectResult([revisionBounds(state.revisions)]);
  }
  if (sql.includes("from app.schema_revisions")) {
    return selectResult(state.revisions);
  }
  if (sql.includes("private.current_schema_state")) {
    return selectResult([
      {
        current_revision: state.currentRevision,
        minimum_runtime_revision: state.minimumRuntimeRevision,
      },
    ]);
  }
  if (sql.startsWith("BEGIN")) return controlResult("BEGIN");
  if (sql.startsWith("SET")) return controlResult("SET");
  if (sql === "ROLLBACK") return controlResult("ROLLBACK");
  return { command: "UNKNOWN", rowCount: null, rows: [] };
}

function databaseClient(
  state: FixtureState = validState,
  options: ClientOptions = {},
): ClientFixture {
  const calls: string[] = [];
  const client = {
    connect: (): Promise<true> => {
      calls.push("connect");
      const result = options.connect?.();
      return options.connect === undefined
        ? Promise.resolve(true)
        : (result as Promise<true>);
    },
    end: (): Promise<true> => {
      calls.push("end");
      const result = options.end?.();
      return options.end === undefined
        ? Promise.resolve(true)
        : (result as Promise<true>);
    },
    query: (sql: string): Promise<LocalDatabaseStateQueryResult> => {
      calls.push(sql);
      const defaultResult = defaultQueryResult(sql, state);
      const result = options.query?.(sql, defaultResult);
      return (
        options.query === undefined ? Promise.resolve(defaultResult) : result
      ) as Promise<LocalDatabaseStateQueryResult>;
    },
  } satisfies LocalDatabaseStateClient;
  return { calls, client };
}

function normalized(sql: string): string {
  return sql.replace(/\s+/gu, " ").trim();
}

async function assertFixedFailure(
  operation: () => Promise<unknown>,
  pattern: RegExp,
): Promise<void> {
  await assert.rejects(operation(), (error: unknown) => {
    assert.equal(error instanceof LocalDatabaseStateReadError, true);
    assert.match((error as Error).message, pattern);
    assert.doesNotMatch(
      (error as Error).message,
      new RegExp(plantedSecret, "u"),
    );
    assert.equal(Object.hasOwn(error as object, "cause"), false);
    return true;
  });
}

test("captures one frozen state and composes with the pure verifier", async () => {
  const fixture = databaseClient();
  const state = await readLocalDatabaseState(fixture.client);

  assert.deepEqual(state, {
    currentRevision: version,
    history: [{ name, statements: [...statements], version }],
    minimumRuntimeRevision: minimumRuntimeVersion,
    revisions: [{ releaseSha: null, revision: version }],
  });
  assert.doesNotThrow(() => verifyLocalDatabaseState([migration], state));
  assert.equal(Object.isFrozen(state), true);
  assert.equal(Object.isFrozen(state.history), true);
  assert.equal(Object.isFrozen(state.history[0]), true);
  assert.equal(Object.isFrozen(state.history[0]?.statements), true);
  assert.equal(Object.isFrozen(state.revisions), true);
  assert.equal(Object.isFrozen(state.revisions[0]), true);
  assert.deepEqual(Object.getOwnPropertyDescriptor(state, "then"), {
    configurable: false,
    enumerable: false,
    value: undefined,
    writable: false,
  });
});

test("uses one exact repeatable-read transaction and the narrow owner role", async () => {
  const fixture = databaseClient();
  await readLocalDatabaseState(fixture.client);

  assert.equal(fixture.calls[0], "connect");
  assert.equal(
    fixture.calls[1],
    "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
  );
  assert.deepEqual(fixture.calls.slice(2, 6), [
    "SET LOCAL statement_timeout = '30s'",
    "SET LOCAL lock_timeout = '1s'",
    "SET LOCAL idle_in_transaction_session_timeout = '30s'",
    "SET LOCAL search_path = ''",
  ]);
  assert.equal(fixture.calls[9], "SET LOCAL ROLE provena_migrator");
  assert.equal(fixture.calls.at(-2), "ROLLBACK");
  assert.equal(fixture.calls.at(-1), "end");
  assert.equal(fixture.calls.includes("COMMIT"), false);

  const historyShapeQuery = normalized(fixture.calls[6]!);
  const historyByteBoundsQuery = normalized(fixture.calls[7]!);
  const historyQuery = normalized(fixture.calls[8]!);
  const revisionBoundsQuery = normalized(fixture.calls[10]!);
  const revisionQuery = normalized(fixture.calls[11]!);
  const currentQuery = normalized(fixture.calls[12]!);
  assert.match(
    historyShapeQuery,
    /with ledger as materialized.*limit 10001.*count\(\*\).*cardinality/u,
  );
  assert.doesNotMatch(historyShapeQuery, /unnest/u);
  assert.match(historyShapeQuery, /array_ndims.*array_lower/u);
  assert.match(
    historyByteBoundsQuery,
    /with ledger as materialized.*limit 10001.*statement_values as materialized.*unnest.*octet_length.*null_statement_count/u,
  );
  assert.match(
    historyQuery,
    /from supabase_migrations\.schema_migrations.*order by migration\.version collate pg_catalog\."C" asc limit 10001/u,
  );
  assert.match(
    revisionBoundsQuery,
    /with ledger as materialized.*from app\.schema_revisions.*limit 10001.*count\(\*\)/u,
  );
  assert.match(
    revisionQuery,
    /release_sha is null as release_sha_is_null.*order by revision\.revision collate pg_catalog\."C" asc limit 10001/u,
  );
  assert.doesNotMatch(
    revisionQuery,
    /select revision\.revision, revision\.release_sha from/u,
  );
  assert.match(
    currentQuery,
    /with current_state as materialized.*private\.current_schema_state\(\).*minimum_runtime_revision.*octet_length.*<= 14/u,
  );
});

test("rejects noncanonical and excessive history metadata before payload read", async () => {
  const candidates = [
    { change: { migration_count: "01" }, phase: "shape" },
    { change: { migration_count: "10001" }, phase: "shape" },
    { change: { statement_count: "100001" }, phase: "shape" },
    { change: { maximum_version_bytes: "15" }, phase: "shape" },
    { change: { maximum_name_bytes: "101" }, phase: "shape" },
    { change: { invalid_statement_array_count: "1" }, phase: "shape" },
    { change: { statement_count: 2 }, phase: "shape" },
    {
      change: { maximum_statement_bytes: String(16 * 1_024 * 1_024 + 1) },
      phase: "bytes",
    },
    {
      change: {
        total_statement_bytes: String(192 * 1_024 * 1_024 + 1),
      },
      phase: "bytes",
    },
    { change: { total_statement_bytes: "1e2" }, phase: "bytes" },
    { change: { null_statement_count: "1" }, phase: "bytes" },
  ] as const;

  for (const candidate of candidates) {
    const fixture = databaseClient(validState, {
      query: (sql, defaultResult) =>
        Promise.resolve(
          (candidate.phase === "shape" && sql.includes("migration_count")) ||
            (candidate.phase === "bytes" &&
              sql.includes("null_statement_count"))
            ? selectResult([
                {
                  ...historyBounds(validState.history),
                  ...candidate.change,
                },
              ])
            : defaultResult,
        ),
    });
    await assertFixedFailure(
      () => readLocalDatabaseState(fixture.client),
      /migration ledger is unreadable/u,
    );
    assert.equal(
      fixture.calls.filter((call) =>
        call.includes("order by migration.version"),
      ).length,
      0,
    );
    if (candidate.phase === "shape") {
      assert.equal(
        fixture.calls.some((call) => call.includes("null_statement_count")),
        false,
      );
    }
    assert.equal(fixture.calls.at(-2), "ROLLBACK");
    assert.equal(fixture.calls.at(-1), "end");
  }
});

test("rejects malformed history rows, statement arrays, and byte totals", async () => {
  let accessorReads = 0;
  const accessorRow = { name, statements: [...statements], version };
  Object.defineProperty(accessorRow, "name", {
    enumerable: true,
    get: () => {
      accessorReads += 1;
      return plantedSecret;
    },
  });
  const revokedStatements = Proxy.revocable([...statements], {});
  revokedStatements.revoke();
  const oversizedStatement = "x".repeat(16 * 1_024 * 1_024 + 1);
  const candidates: readonly unknown[][] = [
    [],
    [null],
    [accessorRow],
    [{ name, statements: revokedStatements.proxy, version }],
    [{ name: "x".repeat(101), statements: [...statements], version }],
    [{ name, statements: [oversizedStatement], version }],
  ];

  for (const history of candidates) {
    const fixture = databaseClient(validState, {
      query: (sql, defaultResult) =>
        Promise.resolve(
          sql.includes("migration_count")
            ? selectResult([historyBounds(validState.history)])
            : sql.includes("order by migration.version")
              ? selectResult(history)
              : defaultResult,
        ),
    });
    await assertFixedFailure(
      () => readLocalDatabaseState(fixture.client),
      /migration ledger is unreadable/u,
    );
    assert.equal(fixture.calls.at(-2), "ROLLBACK");
    assert.equal(fixture.calls.at(-1), "end");
  }
  assert.equal(accessorReads, 0);
});

test("requires dense own result arrays and rows without invoking traps", async () => {
  let traps = 0;
  const proxyRow = new Proxy(historyBounds(validState.history), {
    get: () => {
      traps += 1;
      return plantedSecret;
    },
    getOwnPropertyDescriptor: () => {
      traps += 1;
      return undefined;
    },
  });
  const sparseRows = new Array(1);
  const revokedRows = Proxy.revocable([historyBounds(validState.history)], {});
  revokedRows.revoke();
  const results: readonly unknown[] = [
    selectResult([proxyRow]),
    selectResult(sparseRows),
    claimedSelectResult(revokedRows.proxy, 1),
    selectResult(new Array(2)),
  ];

  for (const result of results) {
    const fixture = databaseClient(validState, {
      query: (sql, defaultResult) =>
        Promise.resolve(
          sql.includes("migration_count") ? result : defaultResult,
        ),
    });
    await assertFixedFailure(
      () => readLocalDatabaseState(fixture.client),
      /migration ledger is unreadable/u,
    );
  }
  assert.equal(traps, 0);
});

test("does not invoke unrelated accessors while inspecting declared fields", async () => {
  let reads = 0;
  const historyRow = { ...(validState.history[0] as HistoryRow) };
  const result = { ...selectResult([historyRow]) };
  for (const value of [historyRow, result]) {
    Object.defineProperty(value, "unrelated", {
      enumerable: true,
      get: () => {
        reads += 1;
        throw new Error(plantedSecret);
      },
    });
  }
  const fixture = databaseClient(validState, {
    query: (sql, defaultResult) =>
      Promise.resolve(
        sql.includes("order by migration.version") ? result : defaultResult,
      ),
  });
  await readLocalDatabaseState(fixture.client);
  assert.equal(reads, 0);
});

test("rejects revision bounds, non-null release metadata, and malformed current rows", async () => {
  const cases: readonly {
    readonly expected: RegExp;
    readonly query: (sql: string, defaultResult: unknown) => unknown;
  }[] = [
    {
      expected: /schema compatibility revisions are unreadable/u,
      query: (sql, defaultResult) =>
        Promise.resolve(
          sql.includes("revision_count")
            ? selectResult([
                {
                  ...revisionBounds(validState.revisions),
                  revision_count: "10001",
                },
              ])
            : defaultResult,
        ),
    },
    {
      expected: /schema compatibility revisions are unreadable/u,
      query: (sql, defaultResult) =>
        Promise.resolve(
          sql.includes("from app.schema_revisions") &&
            !sql.includes("revision_count")
            ? selectResult([{ release_sha_is_null: false, revision: version }])
            : defaultResult,
        ),
    },
    {
      expected: /schema compatibility state is unreadable/u,
      query: (sql, defaultResult) =>
        Promise.resolve(
          sql.includes("private.current_schema_state")
            ? selectResult([])
            : defaultResult,
        ),
    },
    {
      expected: /schema compatibility state is unreadable/u,
      query: (sql, defaultResult) =>
        Promise.resolve(
          sql.includes("private.current_schema_state")
            ? selectResult([
                {
                  current_revision: `${version}0`,
                  minimum_runtime_revision: version,
                },
              ])
            : defaultResult,
        ),
    },
  ];

  for (const candidate of cases) {
    const fixture = databaseClient(validState, { query: candidate.query });
    await assertFixedFailure(
      () => readLocalDatabaseState(fixture.client),
      candidate.expected,
    );
    assert.equal(fixture.calls.at(-2), "ROLLBACK");
    assert.equal(fixture.calls.at(-1), "end");
  }
});

test("rejects invalid clients without invoking accessors or proxy traps", async () => {
  let reads = 0;
  const accessorClient = {
    end: () => Promise.resolve(),
    query: () => Promise.resolve({ rows: [] }),
  };
  Object.defineProperty(accessorClient, "connect", {
    get: () => {
      reads += 1;
      return () => Promise.resolve();
    },
  });
  const proxiedClient = new Proxy(databaseClient().client, {
    get: () => {
      reads += 1;
      return undefined;
    },
    getOwnPropertyDescriptor: () => {
      reads += 1;
      return undefined;
    },
  });
  const revokedClient = Proxy.revocable(databaseClient().client, {});
  revokedClient.revoke();

  for (const client of [accessorClient, proxiedClient, revokedClient.proxy]) {
    await assertFixedFailure(
      () =>
        readLocalDatabaseState(client as unknown as LocalDatabaseStateClient),
      /migration state could not be read/u,
    );
  }
  assert.equal(reads, 0);
});

test("contains rejected Promise inputs and never assimilates plain thenables", async () => {
  const rejectedClient = Promise.reject(new Error(plantedSecret));
  await assertFixedFailure(
    () =>
      readLocalDatabaseState(
        rejectedClient as unknown as LocalDatabaseStateClient,
      ),
    /migration state could not be read/u,
  );

  let thenReads = 0;
  const thenable = Object.create(null) as object;
  Object.defineProperty(thenable, "then", {
    get: () => {
      thenReads += 1;
      throw new Error(plantedSecret);
    },
  });
  const fixture = databaseClient(validState, { connect: () => thenable });
  await assertFixedFailure(
    () => readLocalDatabaseState(fixture.client),
    /migration state could not be read/u,
  );
  assert.deepEqual(fixture.calls, ["connect", "end"]);
  assert.equal(thenReads, 0);
  await new Promise<void>((resolve) => setImmediate(resolve));
});

test("drains rejected operation and result-field Promises with fixed errors", async () => {
  const rejectedConnect = databaseClient(validState, {
    connect: () => Promise.reject(new Error(plantedSecret)),
  });
  await assertFixedFailure(
    () => readLocalDatabaseState(rejectedConnect.client),
    /migration state could not be read/u,
  );
  assert.deepEqual(rejectedConnect.calls, ["connect", "end"]);

  const rejectedRows = databaseClient(validState, {
    query: (sql, defaultResult) =>
      Promise.resolve(
        sql.includes("migration_count")
          ? claimedSelectResult(Promise.reject(new Error(plantedSecret)), 1)
          : defaultResult,
      ),
  });
  await assertFixedFailure(
    () => readLocalDatabaseState(rejectedRows.client),
    /migration ledger is unreadable/u,
  );
  assert.equal(rejectedRows.calls.at(-2), "ROLLBACK");
  assert.equal(rejectedRows.calls.at(-1), "end");
  await new Promise<void>((resolve) => setImmediate(resolve));
});

test("drains every bounded required entry before rejecting a payload", async () => {
  const sparseRows = new Array<unknown>(2);
  Object.defineProperty(sparseRows, "1", {
    configurable: true,
    enumerable: true,
    value: Promise.reject(new Error(plantedSecret)),
    writable: true,
  });
  const sparseFixture = databaseClient(validState, {
    query: (sql, defaultResult) =>
      Promise.resolve(
        sql.includes("order by migration.version")
          ? claimedSelectResult(sparseRows, 2)
          : defaultResult,
      ),
  });
  await assertFixedFailure(
    () => readLocalDatabaseState(sparseFixture.client),
    /migration ledger is unreadable/u,
  );
  await new Promise<void>((resolve) => setImmediate(resolve));

  const firstHistoryRow = { statements: [...statements], version };
  Object.defineProperty(firstHistoryRow, "name", {
    enumerable: true,
    get: () => plantedSecret,
  });
  const laterHistoryRejection = Promise.reject(new Error(plantedSecret));
  const historyFixture = databaseClient(validState, {
    query: (sql, defaultResult) =>
      Promise.resolve(
        sql.includes("order by migration.version")
          ? selectResult([
              firstHistoryRow,
              {
                name,
                statements: [...statements],
                version: laterHistoryRejection,
              },
            ])
          : defaultResult,
      ),
  });
  await assertFixedFailure(
    () => readLocalDatabaseState(historyFixture.client),
    /migration ledger is unreadable/u,
  );
  await new Promise<void>((resolve) => setImmediate(resolve));

  const laterStatementRejection = Promise.reject(new Error(plantedSecret));
  const statementFixture = databaseClient(validState, {
    query: (sql, defaultResult) =>
      Promise.resolve(
        sql.includes("order by migration.version")
          ? selectResult([
              {
                name,
                statements: [null, laterStatementRejection],
                version,
              },
            ])
          : defaultResult,
      ),
  });
  await assertFixedFailure(
    () => readLocalDatabaseState(statementFixture.client),
    /migration ledger is unreadable/u,
  );
  await new Promise<void>((resolve) => setImmediate(resolve));

  const laterRevisionRejection = Promise.reject(new Error(plantedSecret));
  const revisionFixture = databaseClient(validState, {
    query: (sql, defaultResult) =>
      Promise.resolve(
        sql.includes("from app.schema_revisions") &&
          !sql.includes("revision_count")
          ? selectResult([
              { revision: version },
              {
                release_sha_is_null: true,
                revision: laterRevisionRejection,
              },
            ])
          : defaultResult,
      ),
  });
  await assertFixedFailure(
    () => readLocalDatabaseState(revisionFixture.client),
    /schema compatibility revisions are unreadable/u,
  );
  await new Promise<void>((resolve) => setImmediate(resolve));
});

test("requires exact normalized evidence for connection, commands, and rows", async () => {
  const badConnection = databaseClient(validState, {
    connect: () => Promise.resolve(undefined),
  });
  await assertFixedFailure(
    () => readLocalDatabaseState(badConnection.client),
    /migration state could not be read/u,
  );
  assert.deepEqual(badConnection.calls, ["connect", "end"]);

  const badBegin = databaseClient(validState, {
    query: (sql, defaultResult) =>
      Promise.resolve(
        sql.startsWith("BEGIN") ? controlResult("SET") : defaultResult,
      ),
  });
  await assertFixedFailure(
    () => readLocalDatabaseState(badBegin.client),
    /migration state could not be read/u,
  );
  assert.equal(badBegin.calls.at(-2), "ROLLBACK");

  for (const change of [
    { command: "UPDATE" },
    { rowCount: 2 },
    { rowCount: null },
  ] as const) {
    const badSelect = databaseClient(validState, {
      query: (sql, defaultResult) =>
        Promise.resolve(
          sql.includes("migration_count")
            ? { ...defaultResult, ...change }
            : defaultResult,
        ),
    });
    await assertFixedFailure(
      () => readLocalDatabaseState(badSelect.client),
      /migration ledger is unreadable/u,
    );
  }

  const badRollback = databaseClient(validState, {
    query: (sql, defaultResult) =>
      Promise.resolve(
        sql === "ROLLBACK" ? controlResult("SET") : defaultResult,
      ),
  });
  await assertFixedFailure(
    () => readLocalDatabaseState(badRollback.client),
    /transaction could not be closed/u,
  );

  const badEnd = databaseClient(validState, {
    end: () => Promise.resolve(undefined),
  });
  await assertFixedFailure(
    () => readLocalDatabaseState(badEnd.client),
    /connection could not be closed/u,
  );
});

test("rejects oversized row and statement arrays before reading index zero", async () => {
  let reads = 0;
  const oversizedRows = new Array(10_001);
  Object.defineProperty(oversizedRows, "0", {
    get: () => {
      reads += 1;
      throw new Error(plantedSecret);
    },
  });
  const rowFixture = databaseClient(validState, {
    query: (sql, defaultResult) =>
      Promise.resolve(
        sql.includes("order by migration.version")
          ? claimedSelectResult(oversizedRows, 10_001)
          : defaultResult,
      ),
  });
  await assertFixedFailure(
    () => readLocalDatabaseState(rowFixture.client),
    /migration ledger is unreadable/u,
  );

  const oversizedStatements = new Array(100_001);
  Object.defineProperty(oversizedStatements, "0", {
    get: () => {
      reads += 1;
      throw new Error(plantedSecret);
    },
  });
  const statementFixture = databaseClient(validState, {
    query: (sql, defaultResult) =>
      Promise.resolve(
        sql.includes("order by migration.version")
          ? selectResult([{ name, statements: oversizedStatements, version }])
          : defaultResult,
      ),
  });
  await assertFixedFailure(
    () => readLocalDatabaseState(statementFixture.client),
    /migration ledger is unreadable/u,
  );
  assert.equal(reads, 0);
});

test("applies constant-time string limits before UTF-8 byte scans", async () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(
    Buffer,
    "byteLength",
  );
  assert.notEqual(originalDescriptor, undefined);
  const originalByteLength = Buffer.byteLength;
  const oversizedStatement = "x".repeat(16 * 1_024 * 1_024 + 1);
  const cases: readonly {
    readonly expected: RegExp;
    readonly expectedScans: number;
    readonly matches: (sql: string) => boolean;
    readonly result: LocalDatabaseStateQueryResult;
  }[] = [
    {
      expected: /migration ledger is unreadable/u,
      expectedScans: 0,
      matches: (sql) => sql.includes("order by migration.version"),
      result: selectResult([
        { name, statements: [...statements], version: `${version}0` },
      ]),
    },
    {
      expected: /migration ledger is unreadable/u,
      expectedScans: 1,
      matches: (sql) => sql.includes("order by migration.version"),
      result: selectResult([
        { name: "x".repeat(101), statements: [...statements], version },
      ]),
    },
    {
      expected: /migration ledger is unreadable/u,
      expectedScans: 2,
      matches: (sql) => sql.includes("order by migration.version"),
      result: selectResult([
        { name, statements: [oversizedStatement], version },
      ]),
    },
    {
      expected: /schema compatibility revisions are unreadable/u,
      expectedScans: 0,
      matches: (sql) =>
        sql.includes("from app.schema_revisions") &&
        !sql.includes("revision_count"),
      result: selectResult([
        { release_sha_is_null: true, revision: `${version}0` },
      ]),
    },
    {
      expected: /schema compatibility state is unreadable/u,
      expectedScans: 0,
      matches: (sql) => sql.includes("private.current_schema_state"),
      result: selectResult([
        {
          current_revision: `${version}0`,
          minimum_runtime_revision: version,
        },
      ]),
    },
  ];

  for (const candidate of cases) {
    let scans = 0;
    const fixture = databaseClient(validState, {
      query: (sql, defaultResult) => {
        if (!candidate.matches(sql)) return Promise.resolve(defaultResult);
        Object.defineProperty(Buffer, "byteLength", {
          ...originalDescriptor,
          value: (value: string, encoding?: BufferEncoding) => {
            scans += 1;
            return originalByteLength(value, encoding);
          },
        });
        return Promise.resolve(candidate.result);
      },
    });
    try {
      await assertFixedFailure(
        () => readLocalDatabaseState(fixture.client),
        candidate.expected,
      );
      assert.equal(scans, candidate.expectedScans);
    } finally {
      Object.defineProperty(Buffer, "byteLength", originalDescriptor!);
    }
  }
});

test("never assimilates direct thenables returned by query or cleanup", async () => {
  let reads = 0;
  const thenable = (): object => {
    const value = Object.create(null) as object;
    Object.defineProperty(value, "then", {
      get: () => {
        reads += 1;
        throw new Error(plantedSecret);
      },
    });
    return value;
  };

  const queryFixture = databaseClient(validState, {
    query: (sql, defaultResult) =>
      sql.includes("migration_count")
        ? thenable()
        : Promise.resolve(defaultResult),
  });
  await assertFixedFailure(
    () => readLocalDatabaseState(queryFixture.client),
    /migration ledger is unreadable/u,
  );

  const rollbackFixture = databaseClient(validState, {
    query: (sql, defaultResult) =>
      sql === "ROLLBACK" ? thenable() : Promise.resolve(defaultResult),
  });
  await assertFixedFailure(
    () => readLocalDatabaseState(rollbackFixture.client),
    /transaction could not be closed/u,
  );

  const endFixture = databaseClient(validState, { end: thenable });
  await assertFixedFailure(
    () => readLocalDatabaseState(endFixture.client),
    /connection could not be closed/u,
  );
  assert.equal(reads, 0);
});

test("shadows inherited then across every internal async result", async () => {
  const originalThen = Object.getOwnPropertyDescriptor(
    Object.prototype,
    "then",
  );
  let inheritedThenReads = 0;
  let armed = false;
  const fixture = databaseClient(validState, {
    query: (sql, defaultResult) => {
      const inertResult = { ...defaultResult };
      Object.defineProperty(inertResult, "then", {
        configurable: false,
        enumerable: false,
        value: undefined,
        writable: false,
      });
      const source = Promise.resolve(
        Object.freeze(inertResult) as LocalDatabaseStateQueryResult,
      );
      if (!armed && sql.includes("migration_count")) {
        armed = true;
        void source.then(() => {
          Object.defineProperty(Object.prototype, "then", {
            configurable: true,
            get: () => {
              inheritedThenReads += 1;
              throw new Error(plantedSecret);
            },
          });
        });
      }
      return source;
    },
  });

  try {
    const state = await readLocalDatabaseState(fixture.client);
    assert.equal(state.currentRevision, version);
    assert.equal(inheritedThenReads, 0);
  } finally {
    if (originalThen === undefined) {
      Reflect.deleteProperty(Object.prototype, "then");
    } else {
      Object.defineProperty(Object.prototype, "then", originalThen);
    }
  }
});

test("returns an owned snapshot detached from mutable adapter rows", async () => {
  const mutableStatements: string[] = [...statements];
  const mutableHistory = { name, statements: mutableStatements, version };
  const mutableRevision = { release_sha_is_null: true, revision: version };
  const snapshot = await readLocalDatabaseState(
    databaseClient({
      currentRevision: version,
      history: [mutableHistory],
      minimumRuntimeRevision: version,
      revisions: [mutableRevision],
    }).client,
  );

  mutableStatements[0] = plantedSecret;
  mutableHistory.name = plantedSecret;
  mutableRevision.revision = plantedSecret;
  assert.deepEqual(snapshot, {
    currentRevision: version,
    history: [{ name, statements: [...statements], version }],
    minimumRuntimeRevision: version,
    revisions: [{ releaseSha: null, revision: version }],
  });
});

test("rolls back exactly once after every post-BEGIN failure and stops reading", async () => {
  const successful = databaseClient();
  await readLocalDatabaseState(successful.client);
  const queryCalls = successful.calls.slice(1, -1);
  const failureTargets = queryCalls.slice(1, -1);

  for (const target of failureTargets) {
    const fixture = databaseClient(validState, {
      query: (sql, defaultResult) =>
        sql === target
          ? Promise.reject(new Error(plantedSecret))
          : Promise.resolve(defaultResult),
    });
    await assertFixedFailure(
      () => readLocalDatabaseState(fixture.client),
      /unreadable|could not be read/u,
    );
    assert.equal(fixture.calls.filter((call) => call === "ROLLBACK").length, 1);
    assert.equal(fixture.calls.filter((call) => call === "end").length, 1);
    assert.equal(fixture.calls.at(-2), "ROLLBACK");
    assert.equal(fixture.calls.at(-1), "end");
    assert.equal(fixture.calls.includes(target), true);
    assert.equal(
      fixture.calls.slice(fixture.calls.indexOf(target) + 1, -2).length,
      0,
    );
  }
});

test("rolls back an uncertain BEGIN and still closes after connect failure", async () => {
  const connectFailure = databaseClient(validState, {
    connect: () => {
      throw new Error(plantedSecret);
    },
  });
  await assertFixedFailure(
    () => readLocalDatabaseState(connectFailure.client),
    /migration state could not be read/u,
  );
  assert.deepEqual(connectFailure.calls, ["connect", "end"]);

  const beginFailure = databaseClient(validState, {
    query: (sql, defaultResult) =>
      sql.startsWith("BEGIN")
        ? Promise.reject(new Error(plantedSecret))
        : Promise.resolve(defaultResult),
  });
  await assertFixedFailure(
    () => readLocalDatabaseState(beginFailure.client),
    /migration state could not be read/u,
  );
  assert.deepEqual(beginFailure.calls, [
    "connect",
    "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
    "ROLLBACK",
    "end",
  ]);
});

test("cleanup uncertainty dominates success and read failures", async () => {
  const rollbackFailure = databaseClient(validState, {
    query: (sql, defaultResult) =>
      sql === "ROLLBACK"
        ? Promise.reject(new Error(plantedSecret))
        : Promise.resolve(defaultResult),
  });
  await assertFixedFailure(
    () => readLocalDatabaseState(rollbackFailure.client),
    /transaction could not be closed/u,
  );

  const endFailure = databaseClient(validState, {
    end: () => Promise.reject(new Error(plantedSecret)),
  });
  await assertFixedFailure(
    () => readLocalDatabaseState(endFailure.client),
    /connection could not be closed/u,
  );

  const bothFail = databaseClient(validState, {
    end: () => Promise.reject(new Error(plantedSecret)),
    query: (sql, defaultResult) =>
      sql === "ROLLBACK" || sql.includes("migration_count")
        ? Promise.reject(new Error(plantedSecret))
        : Promise.resolve(defaultResult),
  });
  await assertFixedFailure(
    () => readLocalDatabaseState(bothFail.client),
    /connection could not be closed/u,
  );
  assert.equal(bothFail.calls.filter((call) => call === "ROLLBACK").length, 1);
  assert.equal(bothFail.calls.filter((call) => call === "end").length, 1);
});

test("invokes captured methods with one inert receiver instead of the client", async () => {
  const receivers: unknown[] = [];
  const calls: string[] = [];
  const client = {
    connect(this: unknown) {
      receivers.push(this);
      calls.push("connect");
      return Promise.resolve(true);
    },
    end(this: unknown) {
      receivers.push(this);
      calls.push("end");
      return Promise.resolve(true);
    },
    query(this: unknown, sql: string) {
      receivers.push(this);
      calls.push(sql);
      return Promise.resolve(defaultQueryResult(sql, validState));
    },
  } satisfies LocalDatabaseStateClient;

  await readLocalDatabaseState(client);
  assert.equal(receivers.length, calls.length);
  assert.equal(
    receivers.every((receiver) => receiver === receivers[0]),
    true,
  );
  assert.notEqual(receivers[0], client);
  assert.equal(Object.isFrozen(receivers[0]), true);
  assert.equal(Object.getPrototypeOf(receivers[0]), null);
});
