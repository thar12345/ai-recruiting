import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import type { LocalSupabaseSessionPreparation } from "./local-supabase-session.js";
import {
  testLocalSupabaseDatabase,
  type LocalSupabaseTestDependencies,
} from "./local-supabase-test.js";
import type {
  LocalSupabaseTopologyRuntime,
  LocalSupabaseTopologyVerification,
} from "./local-supabase-topology.js";
import {
  resolveLocalSupabaseIdentity,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";

interface HarnessOptions {
  readonly command?: () => unknown;
  readonly dispose?: readonly (boolean | Error)[];
  readonly identity?: LocalSupabaseIdentity;
  readonly prepareFailure?: LocalSupabaseSessionPreparation;
  readonly topology?: unknown;
}

const ready = Object.freeze({ state: "ready" as const });
const commandSucceeded = Object.freeze({
  signal: null,
  status: 0,
  stdout: null,
});
const fixtureRoot = mkdtempSync(
  path.join(realpathSync.native(tmpdir()), "provena-database-test-tests-"),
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

function topologyLabel(value: unknown): string {
  if (value instanceof Error) return "error";
  if (typeof value !== "object" || value === null) return "malformed";
  if ("state" in value) return String(value.state);
  if ("failure" in value) return String(value.failure);
  return "malformed";
}

function assertAsyncResultThenShield(value: object): void {
  assert.deepEqual(Object.getOwnPropertyDescriptor(value, "then"), {
    configurable: false,
    enumerable: false,
    value: undefined,
    writable: false,
  });
}

function createHarness(options: HarnessOptions = {}) {
  const events: string[] = [];
  const operations: unknown[][] = [];
  const topologyRuntimes: LocalSupabaseTopologyRuntime[] = [];
  const identity = options.identity ?? nextIdentity();
  const disposeResults = [...(options.dispose ?? [true])];
  const suppliedTopology = Object.hasOwn(options, "topology")
    ? options.topology
    : ready;
  const runtime = Object.freeze({
    desktop: true,
    docker: Object.freeze({
      createNetwork: (): never => {
        events.push("create-network");
        throw new Error("database tests must not create a Docker network");
      },
      inspectNetwork: () => ({ failure: "docker" as const }),
      inspectProjectContainers: () => ({ failure: "docker" as const }),
      removeNetwork: (): never => {
        events.push("remove-network");
        throw new Error("database tests must not remove the Docker network");
      },
      removeProjectContainers: (): never => {
        events.push("remove-containers");
        throw new Error("database tests must not remove Docker containers");
      },
    }),
    identity,
    runSupabase: (...arguments_: unknown[]): unknown => {
      operations.push([...arguments_]);
      events.push(`run:${String(arguments_[0])}`);
      return options.command === undefined
        ? commandSucceeded
        : options.command();
    },
  });
  const session = Object.freeze({
    dispose: (): boolean => {
      events.push("dispose");
      const next = disposeResults.shift() ?? false;
      if (next instanceof Error) throw next;
      return next;
    },
    runtime,
  });
  const preparation = options.prepareFailure ?? Object.freeze({ session });
  const dependencies = Object.freeze({
    prepareSession: (): LocalSupabaseSessionPreparation => {
      events.push("prepare");
      return preparation as LocalSupabaseSessionPreparation;
    },
    verifyTopology: async (
      topologyRuntime: LocalSupabaseTopologyRuntime,
    ): Promise<LocalSupabaseTopologyVerification> => {
      topologyRuntimes.push(topologyRuntime);
      events.push(`verify:${topologyLabel(suppliedTopology)}`);
      if (suppliedTopology instanceof Error) throw suppliedTopology;
      return suppliedTopology as LocalSupabaseTopologyVerification;
    },
  } satisfies LocalSupabaseTestDependencies);
  return { dependencies, events, identity, operations, topologyRuntimes };
}

test("runs the pinned database test exactly once on a ready topology", async () => {
  const harness = createHarness();

  const result = await testLocalSupabaseDatabase(
    harness.dependencies,
    harness.identity,
  );

  assert.deepEqual(result, { state: "passed" });
  assert.equal(Object.isFrozen(result), true);
  assertAsyncResultThenShield(result);
  assert.deepEqual(harness.operations, [["test"]]);
  assert.deepEqual(harness.events, [
    "prepare",
    "verify:ready",
    "run:test",
    "dispose",
  ]);
});

test("requires a fully verified ready topology before testing", async (t) => {
  for (const topologyState of ["absent", "unsafe"] as const) {
    await t.test(topologyState, async () => {
      const harness = createHarness({
        topology: Object.freeze({ state: topologyState }),
      });
      assert.deepEqual(
        await testLocalSupabaseDatabase(harness.dependencies, harness.identity),
        { failure: "topology" },
      );
      assert.deepEqual(harness.operations, []);
      assert.deepEqual(harness.events, [
        "prepare",
        `verify:${topologyState}`,
        "dispose",
      ]);
    });
  }
});

test("passes through every exact topology failure without running tests", async (t) => {
  for (const topologyFailure of [
    "docker",
    "identity",
    "probe",
    "topology",
  ] as const) {
    await t.test(topologyFailure, async () => {
      const harness = createHarness({
        topology: Object.freeze({ failure: topologyFailure }),
      });
      assert.deepEqual(
        await testLocalSupabaseDatabase(harness.dependencies, harness.identity),
        { failure: topologyFailure },
      );
      assert.deepEqual(harness.operations, []);
    });
  }
});

test("maps rejected and malformed topology verification to topology", async (t) => {
  for (const [name, topology] of [
    ["rejected", new Error("credential-bearing topology rejection")],
    ["null", null],
    ["unexpected state", Object.freeze({ state: "foreign" })],
    ["extra field", Object.freeze({ extra: true, state: "ready" })],
  ] as const) {
    await t.test(name, async () => {
      const harness = createHarness({ topology });
      assert.deepEqual(
        await testLocalSupabaseDatabase(harness.dependencies, harness.identity),
        { failure: "topology" },
      );
      assert.deepEqual(harness.operations, []);
    });
  }
});

test("maps every unsuccessful command projection to a fixed test failure", async (t) => {
  for (const [name, command] of [
    ["nonzero", () => Object.freeze({ signal: null, status: 3, stdout: null })],
    [
      "signal",
      () => Object.freeze({ signal: "SIGKILL", status: null, stdout: null }),
    ],
    [
      "error",
      () =>
        Object.freeze({
          error: new Error("credential-bearing test error"),
          signal: null,
          status: null,
          stdout: null,
        }),
    ],
    [
      "throw",
      () => {
        throw new Error("credential-bearing test failure");
      },
    ],
    ["rejected", () => Promise.reject(new Error("test rejection"))],
    ["null", () => null],
    [
      "extra field",
      () =>
        Object.freeze({ extra: true, signal: null, status: 0, stdout: null }),
    ],
    ["callable", () => Object.assign(() => undefined, commandSucceeded)],
    [
      "decorated promise",
      () =>
        Object.assign(Promise.resolve(), {
          signal: null,
          status: 0,
          stdout: null,
        }),
    ],
  ] as const) {
    await t.test(name, async () => {
      const harness = createHarness({ command });
      assert.deepEqual(
        await testLocalSupabaseDatabase(harness.dependencies, harness.identity),
        { failure: "test" },
      );
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.deepEqual(harness.operations, [["test"]]);
      assert.deepEqual(harness.events, [
        "prepare",
        "verify:ready",
        "run:test",
        "dispose",
      ]);
    });
  }
});

test("does not assimilate a non-native command thenable", async () => {
  let thenCalls = 0;
  const harness = createHarness({
    command: () =>
      Object.freeze({
        then: () => {
          thenCalls += 1;
        },
      }),
  });

  assert.deepEqual(
    await testLocalSupabaseDatabase(harness.dependencies, harness.identity),
    { failure: "test" },
  );
  assert.equal(thenCalls, 0);
});

test("never invokes command result accessors", async () => {
  let signalReads = 0;
  let statusReads = 0;
  let stdoutReads = 0;
  const value = Object.create(null) as object;
  Object.defineProperties(value, {
    signal: {
      enumerable: true,
      get: () => {
        signalReads += 1;
        return null;
      },
    },
    status: {
      enumerable: true,
      get: () => {
        statusReads += 1;
        return 0;
      },
    },
    stdout: {
      enumerable: true,
      get: () => {
        stdoutReads += 1;
        throw new Error("credential-bearing test output");
      },
    },
  });
  const harness = createHarness({ command: () => value });

  assert.deepEqual(
    await testLocalSupabaseDatabase(harness.dependencies, harness.identity),
    { failure: "test" },
  );
  assert.equal(signalReads, 0);
  assert.equal(statusReads, 0);
  assert.equal(stdoutReads, 0);
});

test("allows opaque diagnostics without reading stdout", async () => {
  let stdoutReads = 0;
  const value = Object.create(null) as object;
  Object.defineProperties(value, {
    signal: { enumerable: true, value: null },
    status: { enumerable: true, value: 0 },
    stdout: {
      enumerable: true,
      get: () => {
        stdoutReads += 1;
        throw new Error("credential-bearing pgTAP diagnostics");
      },
    },
  });
  const harness = createHarness({ command: () => value });

  assert.deepEqual(
    await testLocalSupabaseDatabase(harness.dependencies, harness.identity),
    { state: "passed" },
  );
  assert.equal(stdoutReads, 0);
});

test("drains rejected command data without exposing it", async () => {
  const harness = createHarness({
    command: () =>
      Object.freeze({
        signal: null,
        status: 0,
        stdout: Promise.reject(
          new Error("credential-bearing pgTAP diagnostic rejection"),
        ),
      }),
  });

  assert.deepEqual(
    await testLocalSupabaseDatabase(harness.dependencies, harness.identity),
    { state: "passed" },
  );
  await new Promise<void>((resolve) => setImmediate(resolve));
});

test("reports identity drift before running the test command", async () => {
  const identity = nextIdentity();
  const harness = createHarness({ identity });
  const dependencies = {
    ...harness.dependencies,
    verifyTopology: async (): Promise<LocalSupabaseTopologyVerification> => {
      harness.events.push("verify:ready");
      unlinkSync(path.join(identity.workdir, "supabase", "config.toml"));
      return ready;
    },
  } satisfies LocalSupabaseTestDependencies;

  assert.deepEqual(await testLocalSupabaseDatabase(dependencies, identity), {
    failure: "identity",
  });
  assert.deepEqual(harness.operations, []);
  assert.deepEqual(harness.events, ["prepare", "verify:ready", "dispose"]);
});

test("passes through session acquisition failures without testing", async () => {
  const harness = createHarness({
    prepareFailure: Object.freeze({ failure: "busy" }),
  });

  assert.deepEqual(
    await testLocalSupabaseDatabase(harness.dependencies, harness.identity),
    { failure: "busy" },
  );
  assert.deepEqual(harness.operations, []);
  assert.deepEqual(harness.events, ["prepare"]);
});

test("retries disposal and lets cleanup uncertainty dominate", async () => {
  const recovered = createHarness({ dispose: [false, true] });
  assert.deepEqual(
    await testLocalSupabaseDatabase(recovered.dependencies, recovered.identity),
    { state: "passed" },
  );
  assert.deepEqual(recovered.events.slice(-2), ["dispose", "dispose"]);

  const uncertain = createHarness({ dispose: [false, false] });
  assert.deepEqual(
    await testLocalSupabaseDatabase(uncertain.dependencies, uncertain.identity),
    { failure: "cleanup" },
  );
  assert.deepEqual(uncertain.events.slice(-2), ["dispose", "dispose"]);
});

test("gives topology verification only the exact read-only facade", async () => {
  const harness = createHarness();
  assert.deepEqual(
    await testLocalSupabaseDatabase(harness.dependencies, harness.identity),
    { state: "passed" },
  );

  assert.equal(harness.topologyRuntimes.length, 1);
  const [runtime] = harness.topologyRuntimes;
  assert.ok(runtime);
  assert.equal(Object.isFrozen(runtime), true);
  assert.deepEqual(Object.keys(runtime).sort(), [
    "desktop",
    "docker",
    "identity",
  ]);
  assert.equal(Object.hasOwn(runtime, "runSupabase"), false);
  assert.equal(Object.isFrozen(runtime.docker), true);
  assert.deepEqual(Object.keys(runtime.docker).sort(), [
    "inspectNetwork",
    "inspectProjectContainers",
  ]);
});

test("shields database-test results from inherited then pollution", async () => {
  const originalThen = Object.getOwnPropertyDescriptor(
    Object.prototype,
    "then",
  );
  let thenCalls = 0;
  Object.defineProperty(Object.prototype, "then", {
    configurable: true,
    value: (_resolve: unknown, reject: (reason: Error) => void) => {
      thenCalls += 1;
      reject(new Error("credential-bearing inherited then rejection"));
    },
  });
  try {
    const suppliedReady = { state: "ready" as const };
    Object.defineProperty(suppliedReady, "then", { value: undefined });
    Object.freeze(suppliedReady);
    const harness = createHarness({ topology: suppliedReady });

    const result = await testLocalSupabaseDatabase(
      harness.dependencies,
      harness.identity,
    );
    assert.deepEqual(result, { state: "passed" });
    assertAsyncResultThenShield(result);
    assert.equal(thenCalls, 0);
  } finally {
    if (originalThen === undefined) {
      Reflect.deleteProperty(Object.prototype, "then");
    } else {
      Object.defineProperty(Object.prototype, "then", originalThen);
    }
  }
});
