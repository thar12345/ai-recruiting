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

import {
  resetLocalSupabase,
  type LocalSupabaseResetDependencies,
} from "./local-supabase-reset.js";
import type { LocalSupabaseSessionPreparation } from "./local-supabase-session.js";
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
  readonly removeProjectContainers?: () => unknown;
  readonly topologies?: readonly unknown[];
}

const absent = Object.freeze({ state: "absent" as const });
const ready = Object.freeze({ state: "ready" as const });
const unsafe = Object.freeze({ state: "unsafe" as const });
const commandSucceeded = Object.freeze({
  signal: null,
  status: 0,
  stdout: null,
});
const fixtureRoot = mkdtempSync(
  path.join(realpathSync.native(tmpdir()), "provena-reset-tests-"),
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
  const suppliedTopologies = [...(options.topologies ?? [ready, ready])];
  const disposeResults = [...(options.dispose ?? [true])];
  const runtime = Object.freeze({
    desktop: true,
    docker: Object.freeze({
      createNetwork: (): never => {
        events.push("create-network");
        throw new Error("reset must not create a Docker network");
      },
      inspectNetwork: () => ({ failure: "docker" as const }),
      inspectProjectContainers: () => ({ failure: "docker" as const }),
      removeNetwork: (): never => {
        events.push("remove-network");
        throw new Error("reset must not remove the Docker network");
      },
      removeProjectContainers: (): unknown => {
        events.push("remove-containers");
        return options.removeProjectContainers?.() ?? true;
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
      const next = suppliedTopologies.shift();
      events.push(`verify:${topologyLabel(next)}`);
      if (next instanceof Error) throw next;
      if (next === undefined) {
        throw new Error("unexpected topology verification");
      }
      return next as LocalSupabaseTopologyVerification;
    },
  } satisfies LocalSupabaseResetDependencies);
  return { dependencies, events, identity, operations, topologyRuntimes };
}

test("resets exactly once between verified ready topologies", async () => {
  const harness = createHarness();

  const result = await resetLocalSupabase(
    harness.dependencies,
    harness.identity,
  );

  assert.deepEqual(result, { state: "ready" });
  assert.equal(Object.isFrozen(result), true);
  assertAsyncResultThenShield(result);
  assert.deepEqual(harness.operations, [["reset"]]);
  assert.deepEqual(harness.events, [
    "prepare",
    "verify:ready",
    "run:reset",
    "verify:ready",
    "dispose",
  ]);
});

test("requires a fully verified ready topology before reset", async (t) => {
  for (const topology of [absent, unsafe]) {
    await t.test(topology.state, async () => {
      const harness = createHarness({ topologies: [topology] });
      assert.deepEqual(
        await resetLocalSupabase(harness.dependencies, harness.identity),
        { failure: "topology" },
      );
      assert.deepEqual(harness.operations, []);
      assert.deepEqual(harness.events, [
        "prepare",
        `verify:${topology.state}`,
        "dispose",
      ]);
    });
  }
});

test("passes through every exact initial topology failure without mutation", async (t) => {
  for (const topologyFailure of [
    "docker",
    "identity",
    "probe",
    "topology",
  ] as const) {
    await t.test(topologyFailure, async () => {
      const harness = createHarness({
        topologies: [Object.freeze({ failure: topologyFailure })],
      });
      assert.deepEqual(
        await resetLocalSupabase(harness.dependencies, harness.identity),
        { failure: topologyFailure },
      );
      assert.deepEqual(harness.operations, []);
      assert.deepEqual(harness.events, [
        "prepare",
        `verify:${topologyFailure}`,
        "dispose",
      ]);
    });
  }
});

test("maps rejected and malformed initial verification to topology", async (t) => {
  for (const [name, topology] of [
    ["rejected", new Error("credential-bearing topology rejection")],
    ["null", null],
    ["unexpected state", Object.freeze({ state: "foreign" })],
    ["extra field", Object.freeze({ extra: true, state: "ready" })],
  ] as const) {
    await t.test(name, async () => {
      const harness = createHarness({ topologies: [topology] });
      assert.deepEqual(
        await resetLocalSupabase(harness.dependencies, harness.identity),
        { failure: "topology" },
      );
      assert.deepEqual(harness.operations, []);
    });
  }
});

test("contains a failed reset and preserves its fixed failure", async (t) => {
  for (const [name, command] of [
    ["nonzero", () => Object.freeze({ signal: null, status: 2, stdout: null })],
    [
      "signal",
      () => Object.freeze({ signal: "SIGKILL", status: null, stdout: null }),
    ],
    [
      "error",
      () =>
        Object.freeze({
          error: new Error("credential-bearing reset error"),
          signal: null,
          status: null,
          stdout: null,
        }),
    ],
    [
      "throw",
      () => {
        throw new Error("credential-bearing reset failure");
      },
    ],
    ["rejected", () => Promise.reject(new Error("reset rejection"))],
    ["malformed", () => null],
    [
      "extra field",
      () =>
        Object.freeze({ extra: true, signal: null, status: 0, stdout: null }),
    ],
  ] as const) {
    await t.test(name, async () => {
      const harness = createHarness({
        command,
        topologies: [ready, ready, absent],
      });
      assert.deepEqual(
        await resetLocalSupabase(harness.dependencies, harness.identity),
        { failure: "reset" },
      );
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.deepEqual(harness.operations, [["reset"]]);
      assert.deepEqual(harness.events, [
        "prepare",
        "verify:ready",
        "run:reset",
        "verify:ready",
        "remove-containers",
        "verify:absent",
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
    topologies: [ready, ready, absent],
  });

  assert.deepEqual(
    await resetLocalSupabase(harness.dependencies, harness.identity),
    { failure: "reset" },
  );
  assert.equal(thenCalls, 0);
});

test("never reads reset output or error accessors", async () => {
  let errorReads = 0;
  let stdoutReads = 0;
  const successfulProjection = Object.create(null) as object;
  Object.defineProperties(successfulProjection, {
    signal: { enumerable: true, value: null },
    status: { enumerable: true, value: 0 },
    stdout: {
      enumerable: true,
      get: () => {
        stdoutReads += 1;
        throw new Error("credential-bearing reset output");
      },
    },
  });
  const successful = createHarness({ command: () => successfulProjection });
  assert.deepEqual(
    await resetLocalSupabase(successful.dependencies, successful.identity),
    { state: "ready" },
  );

  const failedProjection = Object.create(null) as object;
  Object.defineProperties(failedProjection, {
    error: {
      get: () => {
        errorReads += 1;
        throw new Error("credential-bearing reset error");
      },
    },
    signal: { enumerable: true, value: null },
    status: { enumerable: true, value: 0 },
    stdout: { enumerable: true, value: null },
  });
  const failed = createHarness({
    command: () => failedProjection,
    topologies: [ready, ready, absent],
  });
  assert.deepEqual(
    await resetLocalSupabase(failed.dependencies, failed.identity),
    { failure: "reset" },
  );
  assert.equal(errorReads, 0);
  assert.equal(stdoutReads, 0);
});

test("requires a ready post-reset topology", async (t) => {
  for (const [name, final, expected] of [
    ["absent", absent, "topology"],
    ["unsafe", unsafe, "topology"],
    ["docker", Object.freeze({ failure: "docker" as const }), "docker"],
    ["identity", Object.freeze({ failure: "identity" as const }), "identity"],
    ["probe", Object.freeze({ failure: "probe" as const }), "probe"],
    ["topology", Object.freeze({ failure: "topology" as const }), "topology"],
    ["rejected", new Error("credential-bearing final rejection"), "topology"],
    ["malformed", null, "topology"],
  ] as const) {
    await t.test(name, async () => {
      const topologies =
        final === absent ? [ready, final] : [ready, final, absent];
      const harness = createHarness({ topologies });
      assert.deepEqual(
        await resetLocalSupabase(harness.dependencies, harness.identity),
        { failure: expected },
      );
      assert.equal(
        harness.events.includes("remove-containers"),
        final !== absent,
      );
    });
  }
});

test("stable post-reset absence needs no removal", async () => {
  const harness = createHarness({
    command: () => Object.freeze({ signal: null, status: 1, stdout: null }),
    topologies: [ready, absent],
  });

  assert.deepEqual(
    await resetLocalSupabase(harness.dependencies, harness.identity),
    { failure: "reset" },
  );
  assert.deepEqual(harness.events, [
    "prepare",
    "verify:ready",
    "run:reset",
    "verify:absent",
    "dispose",
  ]);
});

test("authoritative absence can prove containment despite removal failure", async (t) => {
  for (const [name, removeProjectContainers] of [
    ["false", () => false],
    [
      "throw",
      () => {
        throw new Error("credential-bearing removal failure");
      },
    ],
    [
      "rejected",
      () => Promise.reject(new Error("credential-bearing removal rejection")),
    ],
  ] as const) {
    await t.test(name, async () => {
      const harness = createHarness({
        command: () => Object.freeze({ signal: null, status: 1, stdout: null }),
        removeProjectContainers,
        topologies: [ready, ready, absent],
      });
      assert.deepEqual(
        await resetLocalSupabase(harness.dependencies, harness.identity),
        { failure: "reset" },
      );
      await new Promise<void>((resolve) => setImmediate(resolve));
    });
  }
});

test("cleanup uncertainty overrides every primary reset outcome", async (t) => {
  for (const [name, command, final] of [
    [
      "command failure",
      () => Object.freeze({ signal: null, status: 1, stdout: null }),
      ready,
    ],
    ["unsafe postcondition", () => commandSucceeded, unsafe],
    [
      "verifier failure",
      () => commandSucceeded,
      Object.freeze({ failure: "probe" as const }),
    ],
  ] as const) {
    await t.test(name, async () => {
      const harness = createHarness({
        command,
        topologies: [ready, final, ready],
      });
      assert.deepEqual(
        await resetLocalSupabase(harness.dependencies, harness.identity),
        { failure: "cleanup" },
      );
    });
  }
});

test("reports identity drift before invoking reset", async () => {
  const identity = nextIdentity();
  const harness = createHarness({ identity, topologies: [ready] });
  const dependencies = {
    ...harness.dependencies,
    verifyTopology: async (): Promise<LocalSupabaseTopologyVerification> => {
      harness.events.push("verify:ready");
      unlinkSync(path.join(identity.workdir, "supabase", "config.toml"));
      return ready;
    },
  } satisfies LocalSupabaseResetDependencies;

  assert.deepEqual(await resetLocalSupabase(dependencies, identity), {
    failure: "identity",
  });
  assert.deepEqual(harness.operations, []);
  assert.deepEqual(harness.events, ["prepare", "verify:ready", "dispose"]);
});

test("passes through session acquisition failures without reset", async () => {
  const harness = createHarness({
    prepareFailure: Object.freeze({ failure: "busy" }),
  });

  assert.deepEqual(
    await resetLocalSupabase(harness.dependencies, harness.identity),
    { failure: "busy" },
  );
  assert.deepEqual(harness.operations, []);
  assert.deepEqual(harness.events, ["prepare"]);
});

test("retries disposal and lets cleanup uncertainty dominate", async () => {
  const recovered = createHarness({ dispose: [false, true] });
  assert.deepEqual(
    await resetLocalSupabase(recovered.dependencies, recovered.identity),
    { state: "ready" },
  );
  assert.deepEqual(recovered.events.slice(-2), ["dispose", "dispose"]);

  const uncertain = createHarness({ dispose: [false, false] });
  assert.deepEqual(
    await resetLocalSupabase(uncertain.dependencies, uncertain.identity),
    { failure: "cleanup" },
  );
  assert.deepEqual(uncertain.events.slice(-2), ["dispose", "dispose"]);
});

test("gives topology verification only the exact read-only facade", async () => {
  const harness = createHarness();
  assert.deepEqual(
    await resetLocalSupabase(harness.dependencies, harness.identity),
    { state: "ready" },
  );

  assert.equal(harness.topologyRuntimes.length, 2);
  for (const runtime of harness.topologyRuntimes) {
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
  }
});

test("shields reset results from inherited then pollution", async () => {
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
    const harness = createHarness({
      topologies: [suppliedReady, suppliedReady],
    });

    const result = await resetLocalSupabase(
      harness.dependencies,
      harness.identity,
    );
    assert.deepEqual(result, { state: "ready" });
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
