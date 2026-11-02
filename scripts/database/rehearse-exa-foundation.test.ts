import assert from "node:assert/strict";
import test from "node:test";

import type { MigrationFile } from "./migration-contract.js";
import {
  assertRehearsalBase,
  baseFloor,
  baseRevision,
  defaultScale,
  formatReport,
  migrate,
  parseScale,
  runRehearsal,
  withVerifiedLocalDatabase,
  type RehearsalDependencies,
  seedStatements,
  statementBudgets,
  statementLabel,
  verifyAfter,
  type Queryable,
} from "./rehearse-exa-foundation.js";

function recorder(
  answer: (sql: string) => readonly Record<string, unknown>[] = () => [],
  fail: (sql: string) => boolean = () => false,
): Queryable & { readonly calls: string[]; readonly values: unknown[] } {
  const calls: string[] = [];
  const values: unknown[] = [];
  return {
    calls,
    values,
    query: async (sql, parameters) => {
      calls.push(sql);
      if (parameters !== undefined) values.push(...parameters);
      if (fail(sql))
        throw new Error("canceling statement due to statement timeout");
      return { rows: answer(sql) };
    },
  };
}

test("statement budgets follow the migration's own set local statement_timeout", () => {
  assert.deepEqual(
    statementBudgets([
      "set local lock_timeout = '5s'",
      "set local statement_timeout = '120s'",
      "alter table app.x add column y text",
      "set local statement_timeout = '2min'",
      "update app.x set y = 'z'",
      "set local statement_timeout = 0",
      "select 1",
    ]),
    [null, 120_000, 120_000, 120_000, 120_000, null, null],
  );
  assert.deepEqual(
    statementBudgets(["set local statement_timeout = '500ms'", "select 1"]),
    [500, 500],
  );
});

test("statement labels drop comments and collapse whitespace", () => {
  assert.equal(
    statementLabel("-- a comment\nalter table app.x\n  add column y text"),
    "alter table app.x add column y text",
  );
  assert.equal(statementLabel(`select ${"a".repeat(200)}`).length, 110);
});

test("seed statements use only columns that exist at the base revision", () => {
  const statements = seedStatements(defaultScale);
  assert.equal(statements.length, 5);
  const all = statements.join("\n");
  for (const name of [
    "app.person_profile_snapshots",
    "app.candidate_evaluations",
    "app.company_facts",
    "app.company_headcount_history",
    "app.company_funding_rounds",
  ])
    assert.ok(all.includes(`insert into ${name}`), name);
  // Columns and values the migration adds are not there to write yet.
  assert.doesNotMatch(all, /\bprovider\b/u);
  assert.doesNotMatch(all, /'exa/u);
  assert.match(statements[0] ?? "", /generate_series\(1, 200000\)/u);
  assert.match(statements[1] ?? "", /generate_series\(1, 150000\)/u);
  assert.throws(() =>
    seedStatements({
      ...defaultScale,
      evaluations: defaultScale.snapshots + 1,
    }),
  );
});

test("the rehearsal refuses any database but an empty one at the base revision", async () => {
  const ledger = {
    revision: baseRevision,
    minimum_runtime_revision: baseFloor,
  };
  const empty = { snapshots: "0", evaluations: "0", companies: "0" };
  await assertRehearsalBase(
    recorder((sql) => (sql.includes("schema_revisions") ? [ledger] : [empty])),
  );
  await assert.rejects(
    assertRehearsalBase(
      recorder((sql) =>
        sql.includes("schema_revisions")
          ? [{ ...ledger, revision: "20261031090000" }]
          : [empty],
      ),
    ),
    /reset to 20261030235629 first/u,
  );
  await assert.rejects(
    assertRehearsalBase(
      recorder((sql) =>
        sql.includes("schema_revisions")
          ? [ledger]
          : [{ ...empty, snapshots: "1" }],
      ),
    ),
    /empty database only/u,
  );
});

const migrations: readonly MigrationFile[] = Object.freeze([
  {
    filename: "20261031000100_one.sql",
    name: "one",
    version: "20261031000100",
    statements: [
      "begin",
      "set local statement_timeout = '120s'",
      "update app.t set a = 1",
      "reset role",
      "commit",
    ],
  },
  {
    filename: "20261031000200_two.sql",
    name: "two",
    version: "20261031000200",
    statements: ["select 2"],
  },
]);

test("each migration applies atomically with its ledger row and a timing per statement", async () => {
  const database = recorder();
  let now = 0;
  const run = await migrate(database, migrations, () => (now += 1500));
  assert.equal(run.failure, null);
  assert.deepEqual(
    run.timings.map(({ version, label, milliseconds, budgetMilliseconds }) => [
      version,
      label,
      milliseconds,
      budgetMilliseconds,
    ]),
    [
      ["20261031000100", "set local statement_timeout = '120s'", 1500, 120_000],
      ["20261031000100", "update app.t set a = 1", 1500, 120_000],
      ["20261031000100", "reset role", 1500, 120_000],
      ["20261031000200", "select 2", 1500, null],
    ],
  );
  assert.deepEqual(
    database.calls.filter((sql) => /^(begin|commit|reset role)$/u.test(sql)),
    [
      "begin",
      "reset role",
      "reset role",
      "commit",
      "begin",
      "reset role",
      "commit",
    ],
  );
  assert.ok(database.values.includes("20261031000100"));
  assert.ok(database.values.includes("20261031000200"));
});

test("a statement cancelled by its budget rolls back its migration and stops the run", async () => {
  const database = recorder(
    () => [],
    (sql) => sql === "update app.t set a = 1",
  );
  let now = 0;
  const run = await migrate(database, migrations, () => (now += 70_000));
  assert.equal(run.failure?.version, "20261031000100");
  assert.equal(run.failure?.label, "update app.t set a = 1");
  assert.equal(run.failure?.budgetMilliseconds, 120_000);
  assert.match(run.failure?.message ?? "", /statement timeout/u);
  assert.ok(database.calls.includes("rollback"));
  assert.ok(!database.calls.includes("commit"));
  assert.equal(
    database.calls.filter((sql) => sql === "select 2").length,
    0,
    "no later migration runs after a failure",
  );
  const lines = formatReport(defaultScale, 1000, run, [], 1000);
  assert.ok(lines.some((line) => line.startsWith("FAILED 20261031000100")));
});

test("verification reports a changed count, an unbackfilled row and a stale ledger", async () => {
  const before = { snapshots: "10", companies: "3" };
  const passing = recorder((sql) => {
    if (sql.includes("schema_revisions"))
      return [
        {
          revision: "20261102070056",
          minimum_runtime_revision: "20261101021046",
        },
      ];
    if (sql.includes("as snapshots")) return [before];
    return [{ offending: "0" }];
  });
  assert.deepEqual(await verifyAfter(passing, before), []);
  const failing = recorder((sql) => {
    if (sql.includes("schema_revisions"))
      return [
        {
          revision: "20261031085646",
          minimum_runtime_revision: "20261031000300",
        },
      ];
    if (sql.includes("as snapshots")) return [{ ...before, snapshots: "9" }];
    return [{ offending: sql.includes("provider is null") ? "4" : "0" }];
  });
  const failures = await verifyAfter(failing, before);
  assert.ok(failures.some((line) => line.startsWith("snapshots changed")));
  assert.ok(
    failures.some((line) => line.includes("every snapshot has a provider: 4")),
  );
  assert.ok(
    failures.some((line) => line.startsWith("ledger is 20261031085646")),
  );
});

test("the report lists statements over the threshold with the share of their budget", () => {
  const lines = formatReport(
    defaultScale,
    12_000,
    {
      failure: null,
      timings: [
        {
          version: "20261031000100",
          label: "update app.person_profile_snapshots",
          milliseconds: 61_000,
          budgetMilliseconds: 120_000,
        },
        {
          version: "20261031000100",
          label: "select 1",
          milliseconds: 20,
          budgetMilliseconds: 120_000,
        },
      ],
    },
    [],
    1000,
  );
  assert.ok(
    lines.includes(
      "  20261031000100 61.00s (budget 120.00s, 51% used): update app.person_profile_snapshots",
    ),
  );
  assert.ok(!lines.some((line) => line.includes("select 1")));
});

test("arguments are bounded and the run needs the disposable-local confirmation", async () => {
  assert.equal(parseScale([]).snapshots, 200_000);
  assert.equal(
    parseScale(["--snapshots=500", "--evaluations=400"]).evaluations,
    400,
  );
  for (const bad of [
    "--snapshots=0",
    "--snapshots=9000000",
    "--unknown=1",
    "--snapshots",
    "--evaluations=300000",
    "--funding-rounds=6",
  ])
    assert.throws(() => parseScale([bad]), Error, bad);
  const errors: unknown[] = [];
  const original = console.error;
  console.error = (message: unknown) => errors.push(message);
  try {
    assert.equal(await runRehearsal([]), 2);
  } finally {
    console.error = original;
  }
  assert.equal(errors.length, 1);
});

function guarded(options: {
  readonly prepared?: unknown;
  readonly topology?: readonly unknown[];
}): {
  readonly dependencies: RehearsalDependencies;
  readonly events: string[];
} {
  const events: string[] = [];
  const topology = [...(options.topology ?? [{ state: "ready" }])];
  const dependencies = {
    createClient: () => ({
      connect: async () => events.push("connect"),
      end: async () => events.push("end"),
      query: async () => ({ rows: [] }),
    }),
    prepareSession: () =>
      (options.prepared ?? {
        session: {
          dispose: () => events.push("dispose"),
          runtime: {},
        },
      }) as ReturnType<RehearsalDependencies["prepareSession"]>,
    resetToBase: () => events.push("reset"),
    verifyTopology: async () => {
      events.push("verify");
      return (topology.shift() ?? { state: "ready" }) as Awaited<
        ReturnType<RehearsalDependencies["verifyTopology"]>
      >;
    },
  } satisfies RehearsalDependencies;
  return { dependencies, events };
}

test("the rehearsal never connects without the lifecycle lock and a verified stack", async () => {
  const busy = guarded({ prepared: { failure: "busy" } });
  assert.equal(
    await withVerifiedLocalDatabase(
      { resetToBase: true },
      busy.dependencies,
      async () => "ran",
    ),
    "refused",
  );
  assert.deepEqual(busy.events, []);

  for (const state of ["unsafe", "absent"]) {
    const unverified = guarded({ topology: [{ state }] });
    assert.equal(
      await withVerifiedLocalDatabase(
        { resetToBase: true },
        unverified.dependencies,
        async () => "ran",
      ),
      "refused",
    );
    assert.deepEqual(unverified.events, ["verify", "dispose"]);
  }

  const failed = guarded({ topology: [{ failure: "probe" }] });
  assert.equal(
    await withVerifiedLocalDatabase(
      { resetToBase: false },
      failed.dependencies,
      async () => "ran",
    ),
    "refused",
  );
  assert.deepEqual(failed.events, ["verify", "dispose"]);
});

test("a reset to base happens only after verification and is verified again before connecting", async () => {
  const reset = guarded({});
  assert.equal(
    await withVerifiedLocalDatabase(
      { resetToBase: true },
      reset.dependencies,
      async () => {
        reset.events.push("work");
        return "ran";
      },
    ),
    "ran",
  );
  assert.deepEqual(reset.events, [
    "verify",
    "reset",
    "verify",
    "connect",
    "work",
    "end",
    "dispose",
  ]);

  const unsafeAfter = guarded({
    topology: [{ state: "ready" }, { state: "unsafe" }],
  });
  assert.equal(
    await withVerifiedLocalDatabase(
      { resetToBase: true },
      unsafeAfter.dependencies,
      async () => "ran",
    ),
    "refused",
  );
  assert.deepEqual(unsafeAfter.events, [
    "verify",
    "reset",
    "verify",
    "dispose",
  ]);

  const plain = guarded({});
  await withVerifiedLocalDatabase(
    { resetToBase: false },
    plain.dependencies,
    async () => "ran",
  );
  assert.ok(!plain.events.includes("reset"));
  assert.deepEqual(plain.events.slice(-2), ["end", "dispose"]);
});

test("the historical rehearsal refuses a later schema head before acquiring the local stack", async () => {
  const busy = guarded({ prepared: { failure: "busy" } });
  const errors: string[] = [];
  const original = console.error;
  console.error = (message: unknown) => errors.push(String(message));
  try {
    await assert.rejects(
      runRehearsal(
        ["--confirm-disposable-local", "--reset-to-base"],
        busy.dependencies,
      ),
      { code: "ERR_ASSERTION", expected: "20261102070056" },
    );
  } finally {
    console.error = original;
  }
  assert.deepEqual(busy.events, []);
  assert.deepEqual(errors, []);
});
