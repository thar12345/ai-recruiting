import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { MINIMUM_RUNTIME_SCHEMA_REVISION } from "../../packages/database/src/schema-compatibility.js";
import type { LocalSupabaseSessionPreparation } from "./local-supabase-session.js";
import type { LocalSupabaseTopologyVerification } from "./local-supabase-topology.js";
import {
  resolveLocalSupabaseIdentity,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";
import {
  runVerifyDriftCli,
  verifyLocalDatabaseDrift,
  type LocalDatabaseDriftDependencies,
  type LocalDatabaseDriftResult,
} from "./verify-drift.js";
import type { LocalPrismaIntrospectionResult } from "./local-prisma-introspection.js";
import { LocalPrismaIntrospectionError } from "./local-prisma-introspection.js";
import type { DatabaseMigrationState } from "./local-database-state.js";
import type { MigrationFile } from "./migration-contract.js";

const version = "20260101000000";
const checkedSchema = `generator client {
  provider = "prisma-client"
}

datasource db {
  provider = "postgresql"
  schemas  = ["app"]
}
`;
const protectedRevision = `model SchemaRevision {
  revision               String   @id
  appliedAt              DateTime @map("applied_at")
  releaseSha             String?  @map("release_sha")
  minimumRuntimeRevision String   @map("minimum_runtime_revision")

  @@map("schema_revisions")
  @@schema("app")
}`;
const liveSchema = `${checkedSchema.trimEnd()}\n\n${protectedRevision}\n`;
const emptyDiff = Object.freeze({
  signal: null,
  status: 0,
  stdout:
    '{"diff":"","file":null,"schemas":["app","private"],"engine":"pg-delta","message":"Diff generated."}\n',
});

const fixtureRoot = mkdtempSync(
  path.join(realpathSync.native(tmpdir()), "provena-drift-tests-"),
);
test.after(() => rmSync(fixtureRoot, { force: true, recursive: true }));

let fixtureSequence = 0;

function nextIdentity(): LocalSupabaseIdentity {
  fixtureSequence += 1;
  const root = path.join(fixtureRoot, `fixture-${fixtureSequence}`);
  mkdirSync(path.join(root, "supabase"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), "{}\n");
  writeFileSync(
    path.join(root, "supabase", "config.toml"),
    'project_id = "provena-os"\n',
  );
  return resolveLocalSupabaseIdentity(realpathSync.native(root));
}

function inventory(statement = "select 1;"): readonly MigrationFile[] {
  return Object.freeze([
    Object.freeze({
      filename: `${version}_foundation.sql`,
      name: "foundation",
      statements: Object.freeze([statement]),
      version,
    }),
  ]);
}

function state(statement = "select 1;"): DatabaseMigrationState {
  return Object.freeze({
    currentRevision: version,
    history: Object.freeze([
      Object.freeze({
        name: "foundation",
        statements: Object.freeze([statement]),
        version,
      }),
    ]),
    minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
    revisions: Object.freeze([
      Object.freeze({ releaseSha: null, revision: version }),
    ]),
  });
}

const projection: LocalPrismaIntrospectionResult = Object.freeze({
  checkedSchema,
  firstEnrichedLiveSchema: liveSchema,
  secondEnrichedLiveSchema: liveSchema,
});

interface HarnessOptions {
  readonly diff?: unknown;
  readonly dispose?: boolean;
  readonly inventories?: readonly (readonly MigrationFile[] | Error)[];
  readonly projection?: LocalPrismaIntrospectionResult | Error;
  readonly reporterThrows?: boolean;
  readonly throwProjection?: unknown;
  readonly prismaSchema?: string | Error;
  readonly states?: readonly (DatabaseMigrationState | Error)[];
  readonly topologies?: readonly LocalSupabaseTopologyVerification[];
}

function createHarness(options: HarnessOptions = {}) {
  const events: string[] = [];
  const identity = nextIdentity();
  const inventories = [...(options.inventories ?? [inventory(), inventory()])];
  const states = [...(options.states ?? [state(), state()])];
  const topologies = [...(options.topologies ?? [])];
  let topologyCalls = 0;
  const runtime = Object.freeze({
    desktop: true,
    docker: Object.freeze({
      createNetwork: () => false,
      inspectNetwork: () => ({ failure: "docker" as const }),
      inspectProjectContainers: () => ({ failure: "docker" as const }),
      removeNetwork: () => false,
      removeProjectContainers: () => false,
    }),
    identity,
    runSupabase: (...arguments_: unknown[]): unknown => {
      events.push(`supabase:${arguments_.join(",")}`);
      return options.diff ?? emptyDiff;
    },
  });
  const session = Object.freeze({
    dispose: (): boolean => {
      events.push("dispose");
      return options.dispose ?? true;
    },
    runtime,
  });
  const dependencies = Object.freeze({
    introspectPrisma: (): LocalPrismaIntrospectionResult => {
      events.push("prisma");
      if ("throwProjection" in options) throw options.throwProjection;
      if (options.projection instanceof Error) throw options.projection;
      return options.projection ?? projection;
    },
    prepareSession: (): LocalSupabaseSessionPreparation => {
      events.push("prepare");
      return Object.freeze({ session }) as LocalSupabaseSessionPreparation;
    },
    readDatabaseState: async (): Promise<DatabaseMigrationState> => {
      events.push("database");
      const next = states.shift();
      if (next instanceof Error) throw next;
      if (next === undefined) throw new Error("unexpected state read");
      return next;
    },
    readInventory: async (): Promise<readonly MigrationFile[]> => {
      events.push("inventory");
      const next = inventories.shift();
      if (next instanceof Error) throw next;
      if (next === undefined) throw new Error("unexpected inventory read");
      return next;
    },
    readPrismaSchema: (): string => {
      events.push("checked-prisma");
      if (options.prismaSchema instanceof Error) throw options.prismaSchema;
      return options.prismaSchema ?? checkedSchema;
    },
    reportPrismaDiagnostic: (message: string): void => {
      events.push(`diagnostic:${message}`);
      if (options.reporterThrows === true) {
        throw new Error("planted-sensitive-reporter-error");
      }
    },
    verifyTopology: async (): Promise<LocalSupabaseTopologyVerification> => {
      topologyCalls += 1;
      events.push(`topology:${topologyCalls}`);
      return topologies.shift() ?? Object.freeze({ state: "ready" as const });
    },
  } satisfies LocalDatabaseDriftDependencies);
  return { dependencies, events, identity };
}

test("verifies the complete drift contract under one lifecycle session", async () => {
  const harness = createHarness();

  const result = await verifyLocalDatabaseDrift(
    harness.dependencies,
    harness.identity,
  );

  assert.deepEqual(result, { state: "passed" });
  assert.equal(Object.isFrozen(result), true);
  assert.deepEqual(harness.events, [
    "prepare",
    "topology:1",
    "inventory",
    "topology:2",
    "database",
    "topology:3",
    "supabase:diff",
    "topology:4",
    "prisma",
    "topology:5",
    "database",
    "inventory",
    "checked-prisma",
    "topology:6",
    "dispose",
  ]);
});

test("does not inspect migrations or connect unless topology is ready", async () => {
  for (const topology of [
    Object.freeze({ state: "absent" as const }),
    Object.freeze({ state: "unsafe" as const }),
    Object.freeze({ failure: "docker" as const }),
  ]) {
    const harness = createHarness({ topologies: [topology] });
    const result = await verifyLocalDatabaseDrift(
      harness.dependencies,
      harness.identity,
    );
    assert.deepEqual(
      result,
      "failure" in topology
        ? { failure: topology.failure }
        : { failure: "topology" },
    );
    assert.deepEqual(harness.events, ["prepare", "topology:1", "dispose"]);
  }
});

test("reports the failing drift component without retrying it", async (t) => {
  const cases: readonly [string, HarnessOptions, string][] = [
    [
      "inventory",
      { inventories: [new Error("inventory detail")] },
      "inventory",
    ],
    ["database", { states: [new Error("database URL detail")] }, "database"],
    [
      "diff",
      {
        diff: Object.freeze({
          signal: null,
          status: 0,
          stdout:
            '{"diff":"create table app.leaked();","file":null,"schemas":["app","private"],"engine":"pg-delta","message":"Diff generated."}\n',
        }),
      },
      "diff",
    ],
    [
      "prisma",
      {
        projection: Object.freeze({
          checkedSchema,
          firstEnrichedLiveSchema: checkedSchema,
          secondEnrichedLiveSchema: checkedSchema,
        }),
      },
      "prisma",
    ],
  ];

  for (const [name, options, expected] of cases) {
    await t.test(name, async () => {
      const harness = createHarness(options);
      const result = await verifyLocalDatabaseDrift(
        harness.dependencies,
        harness.identity,
      );
      assert.deepEqual(result, { failure: expected });
      assert.equal(harness.events.at(-1), "dispose");
    });
  }
});

test("detects an edited checked migration and a changed final database", async () => {
  const edited = createHarness({
    inventories: [inventory(), inventory("select 2;")],
  });
  assert.deepEqual(
    await verifyLocalDatabaseDrift(edited.dependencies, edited.identity),
    { failure: "inventory" },
  );

  const changedDatabase = createHarness({
    states: [state(), state("select 2;")],
  });
  assert.deepEqual(
    await verifyLocalDatabaseDrift(
      changedDatabase.dependencies,
      changedDatabase.identity,
    ),
    { failure: "database" },
  );
});

test("detects a checked Prisma schema edited during introspection", async () => {
  const harness = createHarness({
    prismaSchema: `${checkedSchema}\n// edited`,
  });
  assert.deepEqual(
    await verifyLocalDatabaseDrift(harness.dependencies, harness.identity),
    { failure: "prisma" },
  );
});

test("Prisma drift diagnostics identify the failing phase without exposing raw errors", async () => {
  const introspection = createHarness({
    projection: new LocalPrismaIntrospectionError(
      "The local app schema could not be introspected with pinned Prisma.",
    ),
  });
  assert.deepEqual(
    await verifyLocalDatabaseDrift(
      introspection.dependencies,
      introspection.identity,
    ),
    { failure: "prisma" },
  );
  assert.ok(
    introspection.events.includes(
      "diagnostic:stage=introspection reason=pull_or_sanitize",
    ),
  );

  const secret =
    "postgresql://admin:planted-sensitive@example.invalid/database";
  const projectionFailure = createHarness({
    projection: Object.freeze({
      checkedSchema,
      firstEnrichedLiveSchema: `${liveSchema}\nmodel Widget {\n  id String @id\n  secret String @default("${secret}")\n  @@schema("app")\n}\n`,
      secondEnrichedLiveSchema: `${liveSchema}\nmodel Widget {\n  id String @id\n  secret String @default("${secret}")\n  @@schema("app")\n}\n`,
    }),
  });
  assert.deepEqual(
    await verifyLocalDatabaseDrift(
      projectionFailure.dependencies,
      projectionFailure.identity,
    ),
    { failure: "prisma" },
  );
  assert.ok(
    projectionFailure.events.includes(
      "diagnostic:stage=projection reason=mismatch",
    ),
  );
  assert.ok(
    projectionFailure.events.some((event) =>
      event.includes("difference=unreviewed_block:missing_checked"),
    ),
  );
  assert.equal(projectionFailure.events.join("\n").includes(secret), false);

  const hostile = new LocalPrismaIntrospectionError("ignored");
  Object.defineProperty(hostile, "message", {
    get: () => {
      throw new Error("planted-sensitive-message-getter");
    },
  });
  const reporterFailure = createHarness({
    projection: hostile,
    reporterThrows: true,
  });
  assert.deepEqual(
    await verifyLocalDatabaseDrift(
      reporterFailure.dependencies,
      reporterFailure.identity,
    ),
    { failure: "prisma" },
  );
  assert.ok(
    reporterFailure.events.includes(
      "diagnostic:stage=introspection reason=unknown",
    ),
  );
  assert.equal(
    reporterFailure.events.join("\n").includes("planted-sensitive"),
    false,
  );

  const proxyFailure = createHarness({
    throwProjection: new Proxy(new Error("planted-sensitive-proxy"), {
      getPrototypeOf: () => {
        throw new Error("planted-sensitive-prototype");
      },
    }),
  });
  assert.deepEqual(
    await verifyLocalDatabaseDrift(
      proxyFailure.dependencies,
      proxyFailure.identity,
    ),
    { failure: "prisma" },
  );
  assert.ok(
    proxyFailure.events.includes(
      "diagnostic:stage=introspection reason=unknown",
    ),
  );
  assert.equal(
    proxyFailure.events.join("\n").includes("planted-sensitive"),
    false,
  );
});

test("stops when topology changes at any later safety checkpoint", async (t) => {
  for (let failedCheck = 2; failedCheck <= 6; failedCheck += 1) {
    await t.test(`checkpoint ${failedCheck}`, async () => {
      const topologies = Array.from({ length: failedCheck }, (_, index) =>
        Object.freeze({
          state:
            index === failedCheck - 1
              ? ("unsafe" as const)
              : ("ready" as const),
        }),
      );
      const harness = createHarness({ topologies });
      assert.deepEqual(
        await verifyLocalDatabaseDrift(harness.dependencies, harness.identity),
        { failure: "topology" },
      );
      assert.equal(
        harness.events.includes(`topology:${failedCheck + 1}`),
        false,
      );
    });
  }
});

test("a lifecycle cleanup failure overrides a successful proof", async () => {
  const harness = createHarness({ dispose: false });
  assert.deepEqual(
    await verifyLocalDatabaseDrift(harness.dependencies, harness.identity),
    { failure: "cleanup" },
  );
});

test("the CLI has fixed success, failure, and usage outcomes", async () => {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const run = (result: LocalDatabaseDriftResult) =>
    runVerifyDriftCli([], {
      stderr: (message) => stderr.push(message),
      stdout: (message) => stdout.push(message),
      verify: async () => result,
    });

  assert.equal(await run({ state: "passed" }), 0);
  assert.deepEqual(stdout, ["Local database drift checks passed."]);
  assert.equal(await run({ failure: "diff" }), 1);
  assert.equal(
    stderr.at(-1),
    "Local database drift checks failed (failure: diff).",
  );
  assert.equal(
    await runVerifyDriftCli(["extra"], {
      stderr: (message) => stderr.push(message),
      stdout: (message) => stdout.push(message),
      verify: async () => ({ state: "passed" }),
    }),
    2,
  );
  assert.equal(stderr.at(-1), "Usage: pnpm db:drift");
});

test("the root db:drift command starts and verifies the local stack", () => {
  const manifest = JSON.parse(
    readFileSync(path.resolve("package.json"), "utf8"),
  ) as { scripts?: Record<string, string> };
  assert.equal(
    manifest.scripts?.["db:drift"],
    "pnpm supabase:start && tsx scripts/database/verify-drift.ts",
  );
});
