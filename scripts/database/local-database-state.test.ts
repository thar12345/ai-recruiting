import assert from "node:assert/strict";
import test from "node:test";

import {
  LocalDatabaseStateError,
  type DatabaseMigrationState,
  verifyLocalDatabaseState,
} from "./local-database-state.js";
import { MINIMUM_RUNTIME_SCHEMA_REVISION } from "../../packages/database/src/schema-compatibility.js";
import type { MigrationFile } from "./migration-contract.js";

const firstMigration: MigrationFile = {
  filename: "20260228010203_create_foundation.sql",
  name: "create_foundation",
  statements: ["select 1", "select 2"],
  version: "20260228010203",
};
const secondMigration: MigrationFile = {
  filename: "20260301010203_add_index.sql",
  name: "add_index",
  statements: ["select 3"],
  version: "20260301010203",
};
const migrations = [firstMigration, secondMigration] as const;

function matchingState(
  checked: readonly MigrationFile[] = migrations,
): DatabaseMigrationState {
  return {
    currentRevision: checked.at(-1)?.version ?? null,
    history: checked.map(({ name, statements, version }) => ({
      name,
      statements: [...statements],
      version,
    })),
    minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
    revisions: checked.map(({ version }) => ({
      releaseSha: null,
      revision: version,
    })),
  };
}

function assertFixedFailure(operation: () => void, pattern: RegExp): void {
  assert.throws(operation, (error: unknown) => {
    assert.equal(error instanceof LocalDatabaseStateError, true);
    assert.match((error as Error).message, pattern);
    assert.doesNotMatch((error as Error).message, /planted-sensitive-value/u);
    return true;
  });
}

test("accepts exact ordered migration, revision, and current alignment", () => {
  const state = matchingState();
  const before = structuredClone(state);
  assert.doesNotThrow(() => verifyLocalDatabaseState(migrations, state));
  assert.deepEqual(state, before);
});

test("rejects every migration-ledger count and order mismatch", () => {
  const baseline = matchingState();
  for (const history of [
    baseline.history.slice(0, 1),
    [...baseline.history, baseline.history[0]!],
    [...baseline.history].reverse(),
    [baseline.history[0]!, baseline.history[0]!],
  ]) {
    assertFixedFailure(
      () => verifyLocalDatabaseState(migrations, { ...baseline, history }),
      /migration ledger/u,
    );
  }
});

test("rejects changed names, versions, statement boundaries, and bytes", () => {
  const baseline = matchingState();
  const first = baseline.history[0]!;
  const second = baseline.history[1]!;
  for (const changed of [
    { ...first, name: null },
    { ...first, name: "planted-sensitive-value" },
    { ...first, version: second.version },
    { ...first, statements: null },
    { ...first, statements: ["select 1"] },
    { ...first, statements: ["select 1", "select 2", "select 3"] },
    { ...first, statements: ["select 2", "select 1"] },
    { ...first, statements: ["select 1 ", "select 2"] },
  ]) {
    assertFixedFailure(
      () =>
        verifyLocalDatabaseState(migrations, {
          ...baseline,
          history: [changed, second],
        }),
      /migration ledger/u,
    );
  }
});

test("rejects every schema-revision count, order, and metadata mismatch", () => {
  const baseline = matchingState();
  const first = baseline.revisions[0]!;
  const second = baseline.revisions[1]!;
  for (const revisions of [
    baseline.revisions.slice(0, 1),
    [...baseline.revisions, first],
    [...baseline.revisions].reverse(),
    [first, first],
    [first, { ...second, revision: "20260301000000" }],
    [first, { ...second, releaseSha: "" }],
    [first, { ...second, releaseSha: "planted-sensitive-value" }],
  ]) {
    assertFixedFailure(
      () => verifyLocalDatabaseState(migrations, { ...baseline, revisions }),
      /schema revisions/u,
    );
  }
});

test("requires the current projection to equal the latest checked revision", () => {
  const baseline = matchingState();
  for (const currentRevision of [
    null,
    firstMigration.version,
    "99999999999999",
    1,
    "planted-sensitive-value",
  ]) {
    assertFixedFailure(
      () =>
        verifyLocalDatabaseState(migrations, {
          ...baseline,
          currentRevision,
        }),
      /current local schema revision/u,
    );
  }
});

test("requires the compatibility floor to match the checked release", () => {
  const baseline = matchingState();
  for (const minimumRuntimeRevision of [
    null,
    "99999999999999",
    1,
    "planted-sensitive-value",
  ]) {
    assertFixedFailure(
      () =>
        verifyLocalDatabaseState(migrations, {
          ...baseline,
          minimumRuntimeRevision,
        }),
      /compatibility floor/u,
    );
  }
});

test("requires dense own arrays and own data rows without invoking accessors", () => {
  const baseline = matchingState();
  const sparseHistory = new Array(2);
  sparseHistory[0] = baseline.history[0];
  assertFixedFailure(
    () =>
      verifyLocalDatabaseState(migrations, {
        ...baseline,
        history: sparseHistory,
      }),
    /migration ledger/u,
  );

  let reads = 0;
  const accessorRow = {
    get name() {
      reads += 1;
      return firstMigration.name;
    },
    statements: firstMigration.statements,
    version: firstMigration.version,
  };
  assertFixedFailure(
    () =>
      verifyLocalDatabaseState(migrations, {
        ...baseline,
        history: [accessorRow, baseline.history[1]],
      }),
    /migration ledger/u,
  );
  assert.equal(reads, 0);

  const inheritedRow = Object.create(baseline.revisions[0]!) as object;
  assertFixedFailure(
    () =>
      verifyLocalDatabaseState(migrations, {
        ...baseline,
        revisions: [inheritedRow, baseline.revisions[1]],
      }),
    /schema revisions/u,
  );
});

test("rejects proxies without invoking traps", () => {
  const baseline = matchingState();
  let traps = 0;
  const proxy = new Proxy(baseline.history[0]!, {
    get: () => {
      traps += 1;
      return "planted-sensitive-value";
    },
    getOwnPropertyDescriptor: () => {
      traps += 1;
      return undefined;
    },
    ownKeys: () => {
      traps += 1;
      return [];
    },
  });
  assertFixedFailure(
    () =>
      verifyLocalDatabaseState(migrations, {
        ...baseline,
        history: [proxy, baseline.history[1]],
      }),
    /migration ledger/u,
  );
  assert.equal(traps, 0);
});

test("maps revoked array proxies to fixed category failures", () => {
  const baseline = matchingState();
  const revoked = (target: unknown[]): unknown => {
    const capability = Proxy.revocable(target, {});
    capability.revoke();
    return capability.proxy;
  };

  assertFixedFailure(
    () =>
      verifyLocalDatabaseState(
        revoked([...migrations]) as readonly MigrationFile[],
        baseline,
      ),
    /checked Supabase migration inventory/u,
  );
  assertFixedFailure(
    () =>
      verifyLocalDatabaseState(migrations, {
        ...baseline,
        history: revoked([...baseline.history]),
      }),
    /migration ledger/u,
  );
  assertFixedFailure(
    () =>
      verifyLocalDatabaseState(migrations, {
        ...baseline,
        revisions: revoked([...baseline.revisions]),
      }),
    /schema revisions/u,
  );
  assertFixedFailure(
    () =>
      verifyLocalDatabaseState(migrations, {
        ...baseline,
        history: [
          {
            ...baseline.history[0]!,
            statements: revoked([...firstMigration.statements]),
          },
          baseline.history[1],
        ],
      }),
    /migration ledger/u,
  );
});

test("reads only required own data without enumerating unrelated fields", () => {
  const baseline = matchingState();
  let reads = 0;
  const snapshot = { ...baseline };
  Object.defineProperty(snapshot, "unrelated", {
    enumerable: true,
    get: () => {
      reads += 1;
      throw new Error("planted-sensitive-value");
    },
  });
  Object.defineProperty(snapshot.history[0]!, "unrelated", {
    enumerable: true,
    get: () => {
      reads += 1;
      throw new Error("planted-sensitive-value");
    },
  });

  assert.doesNotThrow(() => verifyLocalDatabaseState(migrations, snapshot));
  assert.equal(reads, 0);
});

test("rejects oversized candidate arrays before reading any entry", () => {
  const baseline = matchingState();
  const oversizedHistory = new Array(1_000_000);
  Object.defineProperty(oversizedHistory, "0", {
    get: () => {
      throw new Error("planted-sensitive-value");
    },
  });
  assertFixedFailure(
    () =>
      verifyLocalDatabaseState(migrations, {
        ...baseline,
        history: oversizedHistory,
      }),
    /migration ledger/u,
  );

  const oversizedStatements = new Array(1_000_000);
  Object.defineProperty(oversizedStatements, "0", {
    get: () => {
      throw new Error("planted-sensitive-value");
    },
  });
  assertFixedFailure(
    () =>
      verifyLocalDatabaseState(migrations, {
        ...baseline,
        history: [
          { ...baseline.history[0]!, statements: oversizedStatements },
          baseline.history[1],
        ],
      }),
    /migration ledger/u,
  );
});

test("rejects unreadable snapshots and invalid checked inventories", () => {
  for (const snapshot of [
    null,
    [],
    Promise.resolve(matchingState()),
    Object.create(matchingState()) as object,
    { history: [], revisions: [] },
  ]) {
    assertFixedFailure(
      () => verifyLocalDatabaseState(migrations, snapshot),
      /snapshot is unreadable/u,
    );
  }

  for (const checked of [
    [],
    [...migrations].reverse(),
    [firstMigration, firstMigration],
    [{ ...firstMigration, filename: "wrong.sql" }],
    [{ ...firstMigration, statements: [] }],
    [{ ...firstMigration, statements: ["   "] }],
    [{ ...firstMigration, statements: ["select '\0'"] }],
  ]) {
    assertFixedFailure(
      () =>
        verifyLocalDatabaseState(
          checked as readonly MigrationFile[],
          matchingState(),
        ),
      /checked Supabase migration inventory/u,
    );
  }
});

test("contains a rejected checked-inventory value before failing", async () => {
  const rejected = Promise.reject(
    new Error("planted-sensitive-value inventory rejection"),
  );
  assertFixedFailure(
    () =>
      verifyLocalDatabaseState(
        rejected as unknown as readonly MigrationFile[],
        matchingState(),
      ),
    /checked Supabase migration inventory/u,
  );
  await new Promise<void>((resolve) => setImmediate(resolve));
});

test("bounds checked inventory counts before reading entries", () => {
  const tooManyMigrations = new Array(10_001);
  Object.defineProperty(tooManyMigrations, "0", {
    get: () => {
      throw new Error("planted-sensitive-value");
    },
  });
  assertFixedFailure(
    () =>
      verifyLocalDatabaseState(
        tooManyMigrations as readonly MigrationFile[],
        matchingState(),
      ),
    /checked Supabase migration inventory/u,
  );

  const tooManyStatements = new Array(100_001);
  Object.defineProperty(tooManyStatements, "0", {
    get: () => {
      throw new Error("planted-sensitive-value");
    },
  });
  assertFixedFailure(
    () =>
      verifyLocalDatabaseState(
        [
          {
            ...firstMigration,
            statements: tooManyStatements as readonly string[],
          },
        ],
        matchingState([firstMigration]),
      ),
    /checked Supabase migration inventory/u,
  );
});

test("bounds individual and aggregate checked statement lengths", () => {
  const maximumStatement = "x".repeat(16 * 1_024 * 1_024);
  const oversizedStatementMigration = {
    ...firstMigration,
    statements: [`${maximumStatement}x`],
  };
  assertFixedFailure(
    () =>
      verifyLocalDatabaseState(
        [oversizedStatementMigration],
        matchingState([oversizedStatementMigration]),
      ),
    /checked Supabase migration inventory/u,
  );

  const oversizedAggregateMigration = {
    ...firstMigration,
    statements: [
      maximumStatement,
      maximumStatement,
      maximumStatement,
      maximumStatement,
      "x",
    ],
  };
  assertFixedFailure(
    () =>
      verifyLocalDatabaseState(
        [oversizedAggregateMigration],
        matchingState([oversizedAggregateMigration]),
      ),
    /checked Supabase migration inventory/u,
  );
});
