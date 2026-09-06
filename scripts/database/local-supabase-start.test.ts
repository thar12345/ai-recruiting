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
  startLocalSupabase,
  type LocalSupabaseStartDependencies,
} from "./local-supabase-start.js";
import {
  captureLocalSupabasePropertyReader,
  runLocalSupabaseLifecycleOperation,
} from "./local-supabase-transaction.js";
import type { LocalSupabaseSessionPreparation } from "./local-supabase-session.js";
import type {
  LocalSupabaseTopologyRuntime,
  LocalSupabaseTopologyVerification,
} from "./local-supabase-topology.js";
import {
  localSupabaseIdentity,
  resolveLocalSupabaseIdentity,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";

type Topology = LocalSupabaseTopologyVerification | Error;

interface HarnessOptions {
  readonly createNetwork?: boolean | Error;
  readonly dispose?: readonly (boolean | Error)[];
  readonly identity?: LocalSupabaseIdentity;
  readonly prepareFailure?: LocalSupabaseSessionPreparation;
  readonly removeProjectContainers?: boolean | Error;
  readonly runError?: Error;
  readonly runResult?: unknown;
  readonly topologies?: readonly Topology[];
}

const absent = Object.freeze({ state: "absent" as const });
const ready = Object.freeze({ state: "ready" as const });
const unsafe = Object.freeze({ state: "unsafe" as const });
const fixtureRoot = mkdtempSync(
  path.join(realpathSync.native(tmpdir()), "provena-start-tests-"),
);
test.after(() => rmSync(fixtureRoot, { force: true, recursive: true }));

function createRepositoryFixture(name: string): LocalSupabaseIdentity {
  const root = path.join(fixtureRoot, name);
  mkdirSync(path.join(root, "supabase"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), "{}\n");
  writeFileSync(
    path.join(root, "supabase", "config.toml"),
    'project_id = "provena-os"\n',
  );
  return resolveLocalSupabaseIdentity(realpathSync.native(root));
}

async function afterRejectedPromiseTurn<T>(
  operation: () => Promise<T>,
): Promise<T> {
  const result = await operation();
  // Node's test runner fails the test if a rejection remains unhandled here.
  await new Promise<void>((resolve) => setImmediate(resolve));
  return result;
}

function rejectedAccessorValue(label: string): Promise<never> {
  return Promise.reject(new Error(`credential-bearing ${label} rejection`));
}

function assertAsyncResultThenShield(value: object): void {
  assert.deepEqual(Object.getOwnPropertyDescriptor(value, "then"), {
    configurable: false,
    enumerable: false,
    value: undefined,
    writable: false,
  });
}

class ThrowingSpeciesPromise extends Promise<never> {
  static override get [Symbol.species](): PromiseConstructor {
    throw new Error("credential-bearing Promise species failure");
  }
}

const rejectingPromiseSpecies = function (
  executor: (
    resolve: (value: unknown) => void,
    reject: (reason?: unknown) => void,
  ) => void,
): Promise<never> {
  executor(
    () => undefined,
    () => undefined,
  );
  return Promise.reject(
    new Error("credential-bearing derived Promise rejection"),
  );
} as unknown as PromiseConstructor;

class RejectingSpeciesPromise<Value> extends Promise<Value> {
  static override get [Symbol.species](): PromiseConstructor {
    return rejectingPromiseSpecies;
  }
}

function createHarness(options: HarnessOptions = {}) {
  const events: string[] = [];
  const suppliedTopologies = [
    ...(options.topologies ?? [absent, absent, ready]),
  ];
  const disposeResults = [...(options.dispose ?? [true])];
  const runtime = Object.freeze({
    desktop: true,
    docker: Object.freeze({
      createNetwork: (): boolean => {
        events.push("create-network");
        if (options.createNetwork instanceof Error) {
          throw options.createNetwork;
        }
        return options.createNetwork ?? true;
      },
      inspectNetwork: () => ({ failure: "docker" as const }),
      inspectProjectContainers: () => ({ failure: "docker" as const }),
      removeNetwork: (): never => {
        events.push("remove-network");
        throw new Error("start must not remove the Docker network");
      },
      removeProjectContainers: (): boolean => {
        events.push("remove-containers");
        if (options.removeProjectContainers instanceof Error) {
          throw options.removeProjectContainers;
        }
        return options.removeProjectContainers ?? true;
      },
    }),
    identity: options.identity ?? localSupabaseIdentity,
    runSupabase: (operation: string): never | unknown => {
      events.push(`run:${operation}`);
      if (options.runError !== undefined) throw options.runError;
      return (
        options.runResult ??
        Object.freeze({ signal: null, status: 0, stdout: null })
      );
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
    verifyTopology: async (): Promise<LocalSupabaseTopologyVerification> => {
      const next = suppliedTopologies.shift();
      const label =
        next instanceof Error || next === undefined
          ? undefined
          : "state" in next
            ? next.state
            : next.failure;
      events.push(
        next instanceof Error ? "verify:error" : `verify:${label ?? "missing"}`,
      );
      if (next instanceof Error) throw next;
      if (next === undefined)
        throw new Error("unexpected topology verification");
      return next;
    },
  } satisfies LocalSupabaseStartDependencies);
  return { dependencies, events, preparation, runtime, session };
}

test("atomically prepares, starts, verifies, and disposes one locked session", async () => {
  const secretResult = Object.create(null) as {
    readonly signal: null;
    readonly status: 0;
    readonly stdout: string;
  };
  Object.defineProperties(secretResult, {
    signal: { enumerable: true, value: null },
    status: { enumerable: true, value: 0 },
    stdout: {
      enumerable: true,
      get: () => {
        throw new Error("SERVICE_ROLE_KEY=must-not-be-read");
      },
    },
  });
  const harness = createHarness({ runResult: secretResult });

  const result = await startLocalSupabase(harness.dependencies);

  assert.deepEqual(result, { state: "ready" });
  assert.equal(Object.isFrozen(result), true);
  assert.deepEqual(harness.events, [
    "prepare",
    "verify:absent",
    "create-network",
    "verify:absent",
    "run:start",
    "verify:ready",
    "dispose",
  ]);
});

test("treats an already-ready exact topology as an idempotent success", async () => {
  const harness = createHarness({ topologies: [ready] });

  assert.deepEqual(await startLocalSupabase(harness.dependencies), {
    state: "ready",
  });
  assert.deepEqual(harness.events, ["prepare", "verify:ready", "dispose"]);
});

test("recovers an exact-owned unsafe topology before starting", async () => {
  const harness = createHarness({
    removeProjectContainers: false,
    topologies: [unsafe, absent, absent, ready],
  });

  assert.deepEqual(await startLocalSupabase(harness.dependencies), {
    state: "ready",
  });
  assert.deepEqual(harness.events, [
    "prepare",
    "verify:unsafe",
    "remove-containers",
    "verify:absent",
    "create-network",
    "verify:absent",
    "run:start",
    "verify:ready",
    "dispose",
  ]);
});

test("fails closed when an unsafe initial topology cannot be cleared", async () => {
  const harness = createHarness({ topologies: [unsafe, unsafe] });

  assert.deepEqual(await startLocalSupabase(harness.dependencies), {
    failure: "cleanup",
  });
  assert.deepEqual(harness.events, [
    "prepare",
    "verify:unsafe",
    "remove-containers",
    "verify:unsafe",
    "dispose",
  ]);
});

test("passes through fixed initial topology failures without mutation", async () => {
  for (const topologyFailure of ["docker", "identity", "probe"] as const) {
    const harness = createHarness({
      topologies: [{ failure: topologyFailure }],
    });

    assert.deepEqual(await startLocalSupabase(harness.dependencies), {
      failure: topologyFailure,
    });
    assert.deepEqual(harness.events, [
      "prepare",
      `verify:${topologyFailure}`,
      "dispose",
    ]);
  }
});

test("maps a rejected or malformed initial verification to topology", async () => {
  const rejected = createHarness({
    topologies: [new Error("credential-bearing verifier failure")],
  });
  assert.deepEqual(await startLocalSupabase(rejected.dependencies), {
    failure: "topology",
  });
  assert.deepEqual(rejected.events, ["prepare", "verify:error", "dispose"]);

  const malformed = createHarness();
  const dependencies = {
    ...malformed.dependencies,
    verifyTopology: async () => ({ state: "ready", extra: "unsafe" }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(await startLocalSupabase(dependencies), {
    failure: "topology",
  });
  assert.deepEqual(malformed.events, ["prepare", "dispose"]);
});

test("rejects contradictory hidden and non-record topology projections", async () => {
  const contradictoryState = Object.create(null) as object;
  Object.defineProperties(contradictoryState, {
    failure: { value: "docker" },
    state: { enumerable: true, value: "absent" },
  });
  const stateHarness = createHarness({
    topologies: [
      contradictoryState as unknown as LocalSupabaseTopologyVerification,
    ],
  });
  assert.deepEqual(await startLocalSupabase(stateHarness.dependencies), {
    failure: "topology",
  });
  assert.deepEqual(stateHarness.events, [
    "prepare",
    "verify:absent",
    "dispose",
  ]);

  const contradictoryFailure = Object.create(null) as object;
  Object.defineProperties(contradictoryFailure, {
    failure: { enumerable: true, value: "probe" },
    state: { value: "ready" },
  });
  const failureHarness = createHarness({
    topologies: [
      contradictoryFailure as unknown as LocalSupabaseTopologyVerification,
    ],
  });
  assert.deepEqual(await startLocalSupabase(failureHarness.dependencies), {
    failure: "topology",
  });
  assert.deepEqual(failureHarness.events, [
    "prepare",
    "verify:ready",
    "dispose",
  ]);

  const inheritedFailure = Object.assign(
    Object.create({ failure: "docker" }) as object,
    { state: "absent" },
  );
  const inheritedHarness = createHarness({
    topologies: [
      inheritedFailure as unknown as LocalSupabaseTopologyVerification,
    ],
  });
  assert.deepEqual(await startLocalSupabase(inheritedHarness.dependencies), {
    failure: "topology",
  });
  assert.deepEqual(inheritedHarness.events, [
    "prepare",
    "verify:absent",
    "dispose",
  ]);

  const arrayTopology: unknown[] = [];
  Object.defineProperty(arrayTopology, "state", {
    enumerable: true,
    value: "absent",
  });
  const arrayHarness = createHarness({
    topologies: [arrayTopology as unknown as LocalSupabaseTopologyVerification],
  });
  assert.deepEqual(await startLocalSupabase(arrayHarness.dependencies), {
    failure: "topology",
  });
  assert.deepEqual(arrayHarness.events, [
    "prepare",
    "verify:absent",
    "dispose",
  ]);
});

test("does not start unless network creation returns exact true", async () => {
  const harness = createHarness({
    createNetwork: false,
    topologies: [absent, absent],
  });

  assert.deepEqual(await startLocalSupabase(harness.dependencies), {
    failure: "network",
  });
  assert.deepEqual(harness.events, [
    "prepare",
    "verify:absent",
    "create-network",
    "verify:absent",
    "dispose",
  ]);
});

test("rejects a ready topology that races network preparation", async () => {
  const harness = createHarness({
    createNetwork: false,
    topologies: [absent, ready],
  });

  assert.deepEqual(await startLocalSupabase(harness.dependencies), {
    failure: "topology",
  });
  assert.deepEqual(harness.events, [
    "prepare",
    "verify:absent",
    "create-network",
    "verify:ready",
    "dispose",
  ]);
});

test("does not mutate a topology that races network preparation", async () => {
  const harness = createHarness({ topologies: [absent, unsafe] });

  assert.deepEqual(await startLocalSupabase(harness.dependencies), {
    failure: "topology",
  });
  assert.deepEqual(harness.events, [
    "prepare",
    "verify:absent",
    "create-network",
    "verify:unsafe",
    "dispose",
  ]);
});

test("rolls back even a ready topology when the start process throws", async () => {
  const harness = createHarness({
    runError: new Error("credential-bearing start failure"),
    topologies: [absent, absent, ready, absent],
  });

  assert.deepEqual(await startLocalSupabase(harness.dependencies), {
    failure: "start",
  });
  assert.deepEqual(harness.events.slice(-4), [
    "verify:ready",
    "remove-containers",
    "verify:absent",
    "dispose",
  ]);
});

test("rolls back nonzero and malformed start results without reading stdout", async () => {
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  for (const runResult of [
    Object.freeze({ signal: null, status: 6, stdout: null }),
    Object.freeze({ signal: null, status: 0, stdout: null, extra: true }),
    new Proxy(
      {},
      {
        ownKeys: () => {
          throw new Error("SERVICE_ROLE_KEY=must-not-be-enumerated");
        },
      },
    ),
    revoked.proxy,
  ]) {
    const harness = createHarness({
      runResult,
      topologies: [absent, absent, ready, absent],
    });

    assert.deepEqual(await startLocalSupabase(harness.dependencies), {
      failure: "start",
    });
    assert.deepEqual(harness.events.slice(-3), [
      "remove-containers",
      "verify:absent",
      "dispose",
    ]);
  }
});

test("rolls back spawn results with hidden or inherited errors", async () => {
  const hiddenError = Object.create(null) as object;
  Object.defineProperties(hiddenError, {
    error: { value: new Error("credential-bearing spawn failure") },
    signal: { enumerable: true, value: null },
    status: { enumerable: true, value: 0 },
    stdout: { enumerable: true, value: null },
  });
  const inheritedError = Object.assign(
    Object.create({
      error: new Error("credential-bearing spawn failure"),
    }) as object,
    { signal: null, status: 0, stdout: null },
  );

  for (const runResult of [hiddenError, inheritedError]) {
    const harness = createHarness({
      runResult,
      topologies: [absent, absent, ready, absent],
    });
    assert.deepEqual(await startLocalSupabase(harness.dependencies), {
      failure: "start",
    });
    assert.deepEqual(harness.events.slice(-3), [
      "remove-containers",
      "verify:absent",
      "dispose",
    ]);
  }
});

test("rolls back a start that leaves the exact topology absent", async () => {
  const harness = createHarness({
    removeProjectContainers: false,
    topologies: [absent, absent, absent, absent],
  });

  assert.deepEqual(await startLocalSupabase(harness.dependencies), {
    failure: "start",
  });
  assert.deepEqual(harness.events.slice(-4), [
    "verify:absent",
    "remove-containers",
    "verify:absent",
    "dispose",
  ]);
});

test("rolls back a start that leaves an unsafe topology", async () => {
  const harness = createHarness({
    topologies: [absent, absent, unsafe, absent],
  });

  assert.deepEqual(await startLocalSupabase(harness.dependencies), {
    failure: "topology",
  });
  assert.equal(
    harness.events.indexOf("remove-containers") <
      harness.events.lastIndexOf("dispose"),
    true,
  );
});

test("preserves a post-start verifier failure only after proving cleanup", async () => {
  for (const topologyFailure of ["docker", "identity", "probe"] as const) {
    const harness = createHarness({
      topologies: [absent, absent, { failure: topologyFailure }, absent],
    });

    assert.deepEqual(await startLocalSupabase(harness.dependencies), {
      failure: topologyFailure,
    });
    assert.deepEqual(harness.events.slice(-3), [
      "remove-containers",
      "verify:absent",
      "dispose",
    ]);
  }
});

test("cleanup uncertainty overrides the primary start failure", async () => {
  for (const cleanupTopology of [
    ready,
    unsafe,
    { failure: "docker" as const },
    new Error("cleanup probe rejected"),
  ]) {
    const harness = createHarness({
      topologies: [absent, absent, absent, cleanupTopology],
    });

    assert.deepEqual(await startLocalSupabase(harness.dependencies), {
      failure: "cleanup",
    });
    assert.equal(harness.events.at(-1), "dispose");
  }
});

test("cleanup uncertainty survives an inherited state collision", async () => {
  assert.equal(
    Object.getOwnPropertyDescriptor(Object.prototype, "state"),
    undefined,
  );
  Object.defineProperty(Object.prototype, "state", {
    configurable: true,
    value: "ready",
  });
  try {
    const harness = createHarness({
      runResult: Object.freeze({ signal: null, status: 1, stdout: null }),
      topologies: [absent, absent, ready, unsafe],
    });
    assert.deepEqual(await startLocalSupabase(harness.dependencies), {
      failure: "cleanup",
    });
    assert.deepEqual(harness.events.slice(-3), [
      "remove-containers",
      "verify:unsafe",
      "dispose",
    ]);
  } finally {
    Reflect.deleteProperty(Object.prototype, "state");
  }
});

test("prototype pollution cannot hide an acquired session disposer", async () => {
  assert.equal(
    Object.getOwnPropertyDescriptor(Object.prototype, "failure"),
    undefined,
  );
  let disposals = 0;
  let operations = 0;
  const runtime = Object.create(null) as object;
  Object.defineProperties(runtime, {
    desktop: {
      enumerable: true,
      get: () => {
        Object.defineProperty(Object.prototype, "failure", {
          configurable: true,
          value: "cleanup",
        });
        return true;
      },
    },
    docker: { enumerable: true, value: createHarness().runtime.docker },
    identity: { enumerable: true, value: localSupabaseIdentity },
    runSupabase: { enumerable: true, value: () => null },
  });
  const dependencies = {
    prepareSession: () => ({
      session: {
        dispose: () => {
          disposals += 1;
          return true;
        },
        runtime,
      },
    }),
    verifyTopology: async () => ready,
  } as unknown as LocalSupabaseStartDependencies;

  try {
    assert.deepEqual(
      await runLocalSupabaseLifecycleOperation(
        async () => {
          operations += 1;
          return ready;
        },
        () => ({ cleanup: false, result: ready }),
        dependencies,
      ),
      { state: "ready" },
    );
    assert.equal(operations, 1);
    assert.equal(disposals, 1);
  } finally {
    Reflect.deleteProperty(Object.prototype, "failure");
  }
});

test("retries session disposal once and requires exact true", async () => {
  const recovered = createHarness({
    dispose: [false, true],
    topologies: [ready],
  });
  assert.deepEqual(await startLocalSupabase(recovered.dependencies), {
    state: "ready",
  });
  assert.deepEqual(recovered.events, [
    "prepare",
    "verify:ready",
    "dispose",
    "dispose",
  ]);

  const failed = createHarness({
    dispose: [new Error("first"), false],
    topologies: [ready],
  });
  assert.deepEqual(await startLocalSupabase(failed.dependencies), {
    failure: "cleanup",
  });
  assert.deepEqual(failed.events.slice(-2), ["dispose", "dispose"]);
});

test("passes through every exact preparation failure without a runtime call", async () => {
  for (const preparationFailure of [
    "busy",
    "cleanup",
    "docker",
    "environment",
    "executable",
    "home",
    "identity",
    "lock",
    "session",
  ] as const) {
    const harness = createHarness({
      prepareFailure: Object.freeze({ failure: preparationFailure }),
    });

    const result = await startLocalSupabase(harness.dependencies);
    assert.deepEqual(result, { failure: preparationFailure });
    assert.equal(Object.isFrozen(result), true);
    assert.deepEqual(harness.events, ["prepare"]);
  }
});

test("never invokes an inherited disposer for a preparation failure", async () => {
  assert.equal(
    Object.getOwnPropertyDescriptor(Object.prototype, "dispose"),
    undefined,
  );
  let inheritedCalls = 0;
  const harness = createHarness({
    prepareFailure: Object.freeze({ failure: "busy" }),
  });
  Object.defineProperty(Object.prototype, "dispose", {
    configurable: true,
    value: () => {
      inheritedCalls += 1;
      return false;
    },
  });
  try {
    assert.deepEqual(await startLocalSupabase(harness.dependencies), {
      failure: "busy",
    });
    assert.equal(inheritedCalls, 0);
    assert.deepEqual(harness.events, ["prepare"]);
  } finally {
    Reflect.deleteProperty(Object.prototype, "dispose");
  }
});

test("disposes a malformed acquired session before reporting it", async () => {
  const events: string[] = [];
  const dependencies = {
    prepareSession: () => ({
      session: {
        dispose: () => {
          events.push("dispose");
          return true;
        },
        runtime: null,
      },
    }),
    verifyTopology: async () => ready,
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(dependencies), {
    failure: "session",
  });
  assert.deepEqual(events, ["dispose"]);
});

test("disposes a valid session hidden inside any malformed envelope", async () => {
  for (const envelope of ["extra", "contradictory"] as const) {
    const harness = createHarness();
    const preparation =
      envelope === "extra"
        ? { extra: true, session: harness.session }
        : { failure: "busy", session: harness.session };
    const dependencies = {
      ...harness.dependencies,
      prepareSession: () => preparation,
    } as unknown as LocalSupabaseStartDependencies;

    assert.deepEqual(await startLocalSupabase(dependencies), {
      failure: "session",
    });
    assert.deepEqual(harness.events, ["dispose"]);
  }
});

test("reports cleanup when a malformed envelope hides its session", async () => {
  const preparation = Object.create(null) as object;
  Object.defineProperties(preparation, {
    extra: { enumerable: true, value: true },
    session: {
      enumerable: true,
      get: () => {
        throw new Error("session capability unavailable");
      },
    },
  });
  const dependencies = {
    prepareSession: () => preparation,
    verifyTopology: async () => ready,
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(dependencies), {
    failure: "cleanup",
  });
});

test("reports cleanup when a malformed envelope hides a session without a disposer", async () => {
  const harness = createHarness();
  let verifications = 0;
  const dependencies = {
    ...harness.dependencies,
    prepareSession: () => ({
      extra: true,
      session: { runtime: harness.runtime },
    }),
    verifyTopology: async () => {
      verifications += 1;
      return ready;
    },
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(dependencies), {
    failure: "cleanup",
  });
  assert.equal(verifications, 0);
});

test("reports cleanup when a malformed envelope hides a throwing disposer", async () => {
  const harness = createHarness();
  let verifications = 0;
  const session = Object.create(null) as object;
  Object.defineProperties(session, {
    dispose: {
      enumerable: true,
      get: () => {
        throw new Error("disposer unavailable");
      },
    },
    runtime: { enumerable: true, value: harness.runtime },
  });
  const dependencies = {
    ...harness.dependencies,
    prepareSession: () => ({ extra: true, session }),
    verifyTopology: async () => {
      verifications += 1;
      return ready;
    },
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(dependencies), {
    failure: "cleanup",
  });
  assert.equal(verifications, 0);
});

test("preserves explicit cleanup uncertainty on any malformed envelope", async () => {
  let verifications = 0;
  const dependencies = {
    prepareSession: () => ({ extra: true, failure: "cleanup" }),
    verifyTopology: async () => {
      verifications += 1;
      return ready;
    },
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(dependencies), {
    failure: "cleanup",
  });
  assert.equal(verifications, 0);
});

test("disposes a hidden session without downgrading explicit cleanup uncertainty", async () => {
  const harness = createHarness();
  const dependencies = {
    ...harness.dependencies,
    prepareSession: () => ({
      extra: true,
      failure: "cleanup",
      session: harness.session,
    }),
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(dependencies), {
    failure: "cleanup",
  });
  assert.deepEqual(harness.events, ["dispose"]);
});

test("disposes a hidden session when a malformed failure getter throws", async () => {
  const harness = createHarness();
  const preparation = Object.create(null) as object;
  Object.defineProperties(preparation, {
    failure: {
      enumerable: true,
      get: () => {
        throw new Error("failure unavailable");
      },
    },
    session: { enumerable: true, value: harness.session },
  });
  const dependencies = {
    ...harness.dependencies,
    prepareSession: () => preparation,
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(dependencies), {
    failure: "cleanup",
  });
  assert.deepEqual(harness.events, ["dispose"]);
});

test("snapshots cleanup before a malformed session getter can erase it", async () => {
  const harness = createHarness();
  const preparation = Object.create(null) as object;
  Object.defineProperties(preparation, {
    failure: {
      configurable: true,
      enumerable: true,
      value: "cleanup",
    },
    session: {
      enumerable: true,
      get: () => {
        Reflect.deleteProperty(preparation, "failure");
        return harness.session;
      },
    },
  });
  const dependencies = {
    ...harness.dependencies,
    prepareSession: () => preparation,
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(dependencies), {
    failure: "cleanup",
  });
  assert.deepEqual(harness.events, ["dispose"]);
});

test("snapshots a hidden session before a malformed failure getter can erase it", async () => {
  const harness = createHarness();
  const preparation = Object.create(null) as object;
  Object.defineProperties(preparation, {
    failure: {
      enumerable: true,
      get: () => {
        Reflect.deleteProperty(preparation, "session");
        return "cleanup";
      },
    },
    session: {
      configurable: true,
      enumerable: true,
      value: harness.session,
    },
  });
  const dependencies = {
    ...harness.dependencies,
    prepareSession: () => preparation,
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(dependencies), {
    failure: "cleanup",
  });
  assert.deepEqual(harness.events, ["dispose"]);
});

test("captures a nested disposer before a sibling failure getter can erase it", async () => {
  const harness = createHarness();
  const session = {
    dispose: harness.session.dispose,
    runtime: harness.runtime,
  };
  const preparation = Object.create(null) as object;
  Object.defineProperties(preparation, {
    failure: {
      enumerable: true,
      get: () => {
        Reflect.deleteProperty(session, "dispose");
        return "busy";
      },
    },
    session: { enumerable: true, value: session },
  });
  const dependencies = {
    ...harness.dependencies,
    prepareSession: () => preparation,
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(dependencies), {
    failure: "session",
  });
  assert.deepEqual(harness.events, ["dispose"]);
});

test("acquires a session accessor before a failure getter can erase its backing value", async () => {
  const harness = createHarness();
  let hiddenSession: unknown = harness.session;
  const preparation = Object.create(null) as object;
  Object.defineProperties(preparation, {
    failure: {
      enumerable: true,
      get: () => {
        hiddenSession = undefined;
        return "cleanup";
      },
    },
    session: {
      enumerable: true,
      get: () => hiddenSession,
    },
  });
  const dependencies = {
    ...harness.dependencies,
    prepareSession: () => preparation,
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(dependencies), {
    failure: "cleanup",
  });
  assert.deepEqual(harness.events, ["dispose"]);
});

test("cleanup overrides a malformed session whose disposer cannot finish", async () => {
  let disposals = 0;
  const dependencies = {
    prepareSession: () => ({
      session: {
        dispose: () => {
          disposals += 1;
          return false;
        },
        extra: true,
        runtime: null,
      },
    }),
    verifyTopology: async () => ready,
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(dependencies), {
    failure: "cleanup",
  });
  assert.equal(disposals, 2);
});

test("contains hostile rejected Promises before asynchronous boundaries", async () => {
  const topologyHarness = createHarness();
  const topologyDependencies = {
    ...topologyHarness.dependencies,
    verifyTopology: () =>
      new ThrowingSpeciesPromise((_resolve, reject) => {
        reject(new Error("credential-bearing topology rejection"));
      }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(topologyDependencies),
    ),
    { failure: "topology" },
  );
  assert.deepEqual(topologyHarness.events, ["prepare", "dispose"]);

  const operationHarness = createHarness();
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      runLocalSupabaseLifecycleOperation(
        () =>
          new ThrowingSpeciesPromise((_resolve, reject) => {
            reject(new Error("credential-bearing operation rejection"));
          }),
        () => ({ cleanup: false, result: ready }),
        operationHarness.dependencies,
      ),
    ),
    { failure: "cleanup" },
  );
  assert.deepEqual(operationHarness.events, ["prepare", "dispose"]);

  const derivedTopologyHarness = createHarness();
  const derivedTopologyDependencies = {
    ...derivedTopologyHarness.dependencies,
    verifyTopology: () =>
      new RejectingSpeciesPromise<LocalSupabaseTopologyVerification>(
        (resolve) => resolve(ready),
      ),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(derivedTopologyDependencies),
    ),
    { state: "ready" },
  );
  assert.deepEqual(derivedTopologyHarness.events, ["prepare", "dispose"]);

  const derivedOperationHarness = createHarness();
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      runLocalSupabaseLifecycleOperation(
        () =>
          new RejectingSpeciesPromise<typeof ready>((resolve) =>
            resolve(ready),
          ),
        () => ({ cleanup: false, result: ready }),
        derivedOperationHarness.dependencies,
      ),
    ),
    { state: "ready" },
  );
  assert.deepEqual(derivedOperationHarness.events, ["prepare", "dispose"]);
});

test("rejects non-native thenables without invoking them", async () => {
  let operationThenReads = 0;
  const operationThenable = Object.create(null) as object;
  Object.defineProperty(operationThenable, "then", {
    get: () => {
      operationThenReads += 1;
      return () => rejectedAccessorValue("operation thenable");
    },
  });
  const operationHarness = createHarness();
  assert.deepEqual(
    await runLocalSupabaseLifecycleOperation(
      () => operationThenable as unknown as Promise<unknown>,
      () => ({ cleanup: false, result: ready }),
      operationHarness.dependencies,
    ),
    { failure: "cleanup" },
  );
  assert.equal(operationThenReads, 0);
  assert.deepEqual(operationHarness.events, ["prepare", "dispose"]);

  let topologyThenCalls = 0;
  const topologyThenable = {
    then: () => {
      topologyThenCalls += 1;
      return rejectedAccessorValue("topology thenable");
    },
  };
  const topologyHarness = createHarness();
  const topologyDependencies = {
    ...topologyHarness.dependencies,
    verifyTopology: () => topologyThenable,
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(await startLocalSupabase(topologyDependencies), {
    failure: "topology",
  });
  assert.equal(topologyThenCalls, 0);
  assert.deepEqual(topologyHarness.events, ["prepare", "dispose"]);
});

test("sinks rejected Promises from every nominally synchronous capability", async () => {
  const rejectedPreparation = createHarness();
  const preparationDependencies = {
    ...rejectedPreparation.dependencies,
    prepareSession: () =>
      Promise.reject(new Error("credential-bearing preparation rejection")),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(preparationDependencies),
    ),
    { failure: "session" },
  );

  const rejectedNetwork = createHarness({
    createNetwork: false,
    topologies: [absent, absent],
  });
  const networkRuntime = {
    ...rejectedNetwork.runtime,
    docker: {
      ...rejectedNetwork.runtime.docker,
      createNetwork: () =>
        Promise.reject(new Error("credential-bearing network rejection")),
    },
  };
  const networkDependencies = {
    ...rejectedNetwork.dependencies,
    prepareSession: () => ({
      session: { ...rejectedNetwork.session, runtime: networkRuntime },
    }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(networkDependencies),
    ),
    { failure: "network" },
  );

  const rejectedStart = createHarness({
    topologies: [absent, absent, ready, absent],
  });
  const startRuntime = {
    ...rejectedStart.runtime,
    runSupabase: () =>
      Promise.reject(new Error("credential-bearing start rejection")),
  };
  const startDependencies = {
    ...rejectedStart.dependencies,
    prepareSession: () => ({
      session: { ...rejectedStart.session, runtime: startRuntime },
    }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() => startLocalSupabase(startDependencies)),
    { failure: "start" },
  );

  const rejectedRemoval = createHarness({
    topologies: [absent, absent, absent, absent],
  });
  const removalRuntime = {
    ...rejectedRemoval.runtime,
    docker: {
      ...rejectedRemoval.runtime.docker,
      removeProjectContainers: () =>
        Promise.reject(new Error("credential-bearing cleanup rejection")),
    },
  };
  const removalDependencies = {
    ...rejectedRemoval.dependencies,
    prepareSession: () => ({
      session: { ...rejectedRemoval.session, runtime: removalRuntime },
    }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(removalDependencies),
    ),
    { failure: "start" },
  );

  const rejectedDisposal = createHarness({ topologies: [ready] });
  const disposalDependencies = {
    ...rejectedDisposal.dependencies,
    prepareSession: () => ({
      session: {
        ...rejectedDisposal.session,
        dispose: () =>
          Promise.reject(new Error("credential-bearing disposal rejection")),
      },
    }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(disposalDependencies),
    ),
    { failure: "cleanup" },
  );
});

test("sinks an earlier accessor rejection before any later capture fails", async () => {
  const dependencyProjection = Object.create(
    null,
  ) as LocalSupabaseStartDependencies;
  Object.defineProperties(dependencyProjection, {
    prepareSession: {
      enumerable: true,
      get: () => rejectedAccessorValue("dependency"),
    },
    verifyTopology: {
      enumerable: true,
      get: () => {
        throw new Error("later dependency unavailable");
      },
    },
  });
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(dependencyProjection),
    ),
    { failure: "session" },
  );

  const identityProjection = Object.create(null) as LocalSupabaseIdentity;
  Object.defineProperties(identityProjection, {
    networkId: {
      enumerable: true,
      get: () => rejectedAccessorValue("identity"),
    },
    projectId: {
      enumerable: true,
      get: () => {
        throw new Error("later identity unavailable");
      },
    },
    workdir: { enumerable: true, value: localSupabaseIdentity.workdir },
  });
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(createHarness().dependencies, identityProjection),
    ),
    { failure: "identity" },
  );

  let runtimeDisposals = 0;
  const runtimeProjection = Object.create(null) as object;
  Object.defineProperties(runtimeProjection, {
    desktop: {
      enumerable: true,
      get: () => rejectedAccessorValue("runtime"),
    },
    docker: {
      enumerable: true,
      get: () => {
        throw new Error("later runtime field unavailable");
      },
    },
    identity: { enumerable: true, value: localSupabaseIdentity },
    runSupabase: { enumerable: true, value: () => null },
  });
  const runtimeDependencies = {
    prepareSession: () => ({
      session: {
        dispose: () => {
          runtimeDisposals += 1;
          return true;
        },
        runtime: runtimeProjection,
      },
    }),
    verifyTopology: async () => ready,
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(runtimeDependencies),
    ),
    { failure: "session" },
  );
  assert.equal(runtimeDisposals, 1);

  let dockerDisposals = 0;
  const dockerProjection = Object.create(null) as object;
  Object.defineProperties(dockerProjection, {
    createNetwork: {
      enumerable: true,
      get: () => rejectedAccessorValue("Docker method"),
    },
    inspectNetwork: {
      enumerable: true,
      get: () => {
        throw new Error("later Docker method unavailable");
      },
    },
    inspectProjectContainers: { enumerable: true, value: () => null },
    removeNetwork: { enumerable: true, value: () => true },
    removeProjectContainers: { enumerable: true, value: () => true },
  });
  const dockerDependencies = {
    prepareSession: () => ({
      session: {
        dispose: () => {
          dockerDisposals += 1;
          return true;
        },
        runtime: {
          desktop: true,
          docker: dockerProjection,
          identity: localSupabaseIdentity,
          runSupabase: () => null,
        },
      },
    }),
    verifyTopology: async () => ready,
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(dockerDependencies),
    ),
    { failure: "session" },
  );
  assert.equal(dockerDisposals, 1);
});

test("sinks rejected values from session, topology, and spawn projections", async () => {
  const sessionPreparation = Object.create(null) as object;
  Object.defineProperty(sessionPreparation, "session", {
    enumerable: true,
    get: () => rejectedAccessorValue("session"),
  });
  const sessionDependencies = {
    prepareSession: () => sessionPreparation,
    verifyTopology: async () => ready,
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(sessionDependencies),
    ),
    { failure: "cleanup" },
  );

  const disposerHarness = createHarness();
  const rejectedDisposerSession = Object.create(null) as object;
  Object.defineProperties(rejectedDisposerSession, {
    dispose: {
      enumerable: true,
      get: () => rejectedAccessorValue("disposer field"),
    },
    runtime: { enumerable: true, value: disposerHarness.runtime },
  });
  const disposerDependencies = {
    ...disposerHarness.dependencies,
    prepareSession: () => ({ session: rejectedDisposerSession }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(disposerDependencies),
    ),
    { failure: "cleanup" },
  );

  const topologyHarness = createHarness();
  const topologyProjection = Object.create(null) as object;
  Object.defineProperty(topologyProjection, "state", {
    enumerable: true,
    get: () => rejectedAccessorValue("topology"),
  });
  const topologyDependencies = {
    ...topologyHarness.dependencies,
    verifyTopology: async () => topologyProjection,
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(topologyDependencies),
    ),
    { failure: "topology" },
  );

  const signalHarness = createHarness({
    topologies: [absent, absent, ready, absent],
  });
  const spawnProjection = Object.create(null) as object;
  Object.defineProperties(spawnProjection, {
    signal: {
      enumerable: true,
      get: () => rejectedAccessorValue("spawn signal"),
    },
    status: {
      enumerable: true,
      get: () => {
        throw new Error("later spawn status unavailable");
      },
    },
    stdout: { enumerable: true, value: null },
  });
  const signalRuntime = {
    ...signalHarness.runtime,
    runSupabase: () => spawnProjection,
  };
  const signalDependencies = {
    ...signalHarness.dependencies,
    prepareSession: () => ({
      session: { ...signalHarness.session, runtime: signalRuntime },
    }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(signalDependencies),
    ),
    { failure: "start" },
  );

  const stdoutHarness = createHarness({
    topologies: [absent, absent, ready],
  });
  const stdoutRuntime = {
    ...stdoutHarness.runtime,
    runSupabase: () =>
      Object.freeze({
        signal: null,
        status: 0,
        stdout: rejectedAccessorValue("spawn stdout"),
      }),
  };
  const stdoutDependencies = {
    ...stdoutHarness.dependencies,
    prepareSession: () => ({
      session: { ...stdoutHarness.session, runtime: stdoutRuntime },
    }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(stdoutDependencies),
    ),
    { state: "ready" },
  );
});

test("sinks rejected values from operation result envelopes", async () => {
  const cleanupHarness = createHarness();
  const cleanupEnvelope = Object.create(null) as object;
  Object.defineProperties(cleanupEnvelope, {
    cleanup: {
      enumerable: true,
      get: () => rejectedAccessorValue("result cleanup"),
    },
    result: {
      enumerable: true,
      get: () => {
        throw new Error("later result unavailable");
      },
    },
  });
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      runLocalSupabaseLifecycleOperation(
        async () => ready,
        () =>
          cleanupEnvelope as unknown as {
            readonly cleanup: boolean;
            readonly result: typeof ready;
          },
        cleanupHarness.dependencies,
      ),
    ),
    { failure: "cleanup" },
  );
  assert.deepEqual(cleanupHarness.events, ["prepare", "dispose"]);

  const resultHarness = createHarness();
  const resultEnvelope = Object.create(null) as object;
  Object.defineProperties(resultEnvelope, {
    cleanup: { enumerable: true, value: false },
    result: {
      enumerable: true,
      get: () => rejectedAccessorValue("operation result"),
    },
  });
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      runLocalSupabaseLifecycleOperation(
        async () => ready,
        () =>
          resultEnvelope as unknown as {
            readonly cleanup: boolean;
            readonly result: typeof ready;
          },
        resultHarness.dependencies,
      ),
    ),
    { failure: "cleanup" },
  );
  assert.deepEqual(resultHarness.events, ["prepare", "dispose"]);
});

test("drains and rejects callable structural projections", async () => {
  const preparationHarness = createHarness();
  const callablePreparation = Object.assign(() => undefined, {
    session: preparationHarness.session,
  });
  const preparationDependencies = {
    ...preparationHarness.dependencies,
    prepareSession: () => callablePreparation,
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(await startLocalSupabase(preparationDependencies), {
    failure: "session",
  });
  assert.deepEqual(preparationHarness.events, ["dispose"]);

  const sessionHarness = createHarness();
  const callableSession = Object.assign(() => undefined, {
    dispose: sessionHarness.session.dispose,
    runtime: sessionHarness.runtime,
  });
  const sessionDependencies = {
    ...sessionHarness.dependencies,
    prepareSession: () => ({ session: callableSession }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(await startLocalSupabase(sessionDependencies), {
    failure: "session",
  });
  assert.deepEqual(sessionHarness.events, ["dispose"]);

  const topologyHarness = createHarness();
  const callableTopology = Object.assign(() => undefined, {
    state: rejectedAccessorValue("callable topology"),
  });
  const topologyDependencies = {
    ...topologyHarness.dependencies,
    verifyTopology: async () => callableTopology,
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(topologyDependencies),
    ),
    { failure: "topology" },
  );
  assert.deepEqual(topologyHarness.events, ["prepare", "dispose"]);

  const spawnHarness = createHarness({
    topologies: [absent, absent, ready, absent],
  });
  const callableSpawn = Object.assign(() => undefined, {
    error: rejectedAccessorValue("callable spawn"),
    signal: null,
    status: 0,
    stdout: null,
  });
  const spawnRuntime = {
    ...spawnHarness.runtime,
    runSupabase: () => callableSpawn,
  };
  const spawnDependencies = {
    ...spawnHarness.dependencies,
    prepareSession: () => ({
      session: { ...spawnHarness.session, runtime: spawnRuntime },
    }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() => startLocalSupabase(spawnDependencies)),
    { failure: "start" },
  );

  const envelopeHarness = createHarness();
  const callableEnvelope = Object.assign(() => undefined, {
    cleanup: false,
    result: rejectedAccessorValue("callable operation envelope"),
  });
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      runLocalSupabaseLifecycleOperation(
        async () => ready,
        () => callableEnvelope,
        envelopeHarness.dependencies,
      ),
    ),
    { failure: "cleanup" },
  );
  assert.deepEqual(envelopeHarness.events, ["prepare", "dispose"]);
});

test("rejects decorated promises from synchronous record contracts", async () => {
  const preparationHarness = createHarness();
  const decoratedPreparation = Object.assign(
    rejectedAccessorValue("decorated preparation"),
    { session: preparationHarness.session },
  );
  const preparationDependencies = {
    ...preparationHarness.dependencies,
    prepareSession: () => decoratedPreparation,
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(preparationDependencies),
    ),
    { failure: "session" },
  );
  assert.deepEqual(preparationHarness.events, ["dispose"]);

  const spawnHarness = createHarness({
    topologies: [absent, absent, ready, absent],
  });
  const decoratedSpawn = Object.assign(
    rejectedAccessorValue("decorated spawn"),
    { signal: null, status: 0, stdout: null },
  );
  const spawnRuntime = {
    ...spawnHarness.runtime,
    runSupabase: () => decoratedSpawn,
  };
  const spawnDependencies = {
    ...spawnHarness.dependencies,
    prepareSession: () => ({
      session: { ...spawnHarness.session, runtime: spawnRuntime },
    }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() => startLocalSupabase(spawnDependencies)),
    { failure: "start" },
  );
});

test("contains revoked preparation projections", async () => {
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  const dependencies = {
    prepareSession: () => revoked.proxy,
    verifyTopology: async () => ready,
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(dependencies), {
    failure: "cleanup",
  });
});

test("rejects Proxy projections without invoking reflective traps", async () => {
  let descriptorReads = 0;
  let enumerationReads = 0;
  const preparation = new Proxy(Object.create(null) as object, {
    getOwnPropertyDescriptor: () => {
      descriptorReads += 1;
      return rejectedAccessorValue(
        "preparation descriptor trap",
      ) as unknown as PropertyDescriptor;
    },
    ownKeys: () => {
      enumerationReads += 1;
      throw rejectedAccessorValue("preparation enumeration trap");
    },
  });
  const dependencies = {
    prepareSession: () => preparation,
    verifyTopology: async () => ready,
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(
    await afterRejectedPromiseTurn(() => startLocalSupabase(dependencies)),
    { failure: "cleanup" },
  );
  assert.equal(descriptorReads, 0);
  assert.equal(enumerationReads, 0);
});

test("drains rejected fields before rejecting malformed projections", async () => {
  const identityProjection = {
    ...localSupabaseIdentity,
    extra: true,
    networkId: rejectedAccessorValue("malformed identity"),
  } as unknown as LocalSupabaseIdentity;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(createHarness().dependencies, identityProjection),
    ),
    { failure: "identity" },
  );

  const sessionHarness = createHarness();
  const sessionDependencies = {
    ...sessionHarness.dependencies,
    prepareSession: () => ({
      session: {
        dispose: sessionHarness.session.dispose,
        extra: true,
        runtime: rejectedAccessorValue("malformed session runtime"),
      },
    }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(sessionDependencies),
    ),
    { failure: "session" },
  );
  assert.deepEqual(sessionHarness.events, ["dispose"]);

  const runtimeHarness = createHarness();
  const runtimeDependencies = {
    ...runtimeHarness.dependencies,
    prepareSession: () => ({
      session: {
        ...runtimeHarness.session,
        runtime: {
          ...runtimeHarness.runtime,
          desktop: rejectedAccessorValue("malformed runtime"),
          extra: true,
        },
      },
    }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(runtimeDependencies),
    ),
    { failure: "session" },
  );
  assert.deepEqual(runtimeHarness.events, ["dispose"]);

  const dockerHarness = createHarness();
  const dockerDependencies = {
    ...dockerHarness.dependencies,
    prepareSession: () => ({
      session: {
        ...dockerHarness.session,
        runtime: {
          ...dockerHarness.runtime,
          docker: {
            ...dockerHarness.runtime.docker,
            createNetwork: rejectedAccessorValue("malformed Docker runtime"),
            extra: true,
          },
        },
      },
    }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(dockerDependencies),
    ),
    { failure: "session" },
  );
  assert.deepEqual(dockerHarness.events, ["dispose"]);

  const topologyHarness = createHarness();
  const topologyDependencies = {
    ...topologyHarness.dependencies,
    verifyTopology: async () => ({
      extra: true,
      state: rejectedAccessorValue("malformed topology"),
    }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(topologyDependencies),
    ),
    { failure: "topology" },
  );
  assert.deepEqual(topologyHarness.events, ["prepare", "dispose"]);

  const spawnHarness = createHarness({
    topologies: [absent, absent, ready, absent],
  });
  const spawnRuntime = {
    ...spawnHarness.runtime,
    runSupabase: () => {
      const projection = Object.create(null) as object;
      Object.defineProperties(projection, {
        error: {
          enumerable: true,
          value: rejectedAccessorValue("malformed spawn error"),
        },
        extra: { enumerable: true, value: true },
        signal: {
          enumerable: true,
          get: () => {
            Reflect.deleteProperty(projection, "stdout");
            return null;
          },
        },
        status: { enumerable: true, value: 0 },
        stdout: {
          configurable: true,
          enumerable: true,
          value: rejectedAccessorValue("malformed spawn stdout"),
        },
      });
      return projection;
    },
  };
  const spawnDependencies = {
    ...spawnHarness.dependencies,
    prepareSession: () => ({
      session: { ...spawnHarness.session, runtime: spawnRuntime },
    }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() => startLocalSupabase(spawnDependencies)),
    { failure: "start" },
  );

  const resultHarness = createHarness();
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      runLocalSupabaseLifecycleOperation(
        async () => ready,
        () => ({
          cleanup: false,
          extra: true,
          result: rejectedAccessorValue("malformed operation result"),
        }),
        resultHarness.dependencies,
      ),
    ),
    { failure: "cleanup" },
  );
  assert.deepEqual(resultHarness.events, ["prepare", "dispose"]);
});

test("drains a result value before a sibling envelope getter throws", async () => {
  const harness = createHarness();
  const envelope = Object.create(null) as object;
  Object.defineProperties(envelope, {
    cleanup: {
      enumerable: true,
      get: () => {
        throw new Error("cleanup projection unavailable");
      },
    },
    result: {
      enumerable: true,
      value: rejectedAccessorValue("sibling operation result"),
    },
  });

  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      runLocalSupabaseLifecycleOperation(
        async () => ready,
        () =>
          envelope as unknown as {
            readonly cleanup: boolean;
            readonly result: typeof ready;
          },
        harness.dependencies,
      ),
    ),
    { failure: "cleanup" },
  );
  assert.deepEqual(harness.events, ["prepare", "dispose"]);
});

test("memoizes accessor-backed property snapshots", () => {
  let valueReads = 0;
  const valueProjection = Object.create(null) as object;
  Object.defineProperty(valueProjection, "value", {
    enumerable: true,
    get: () => {
      valueReads += 1;
      return "captured";
    },
  });
  const readValue = captureLocalSupabasePropertyReader(
    valueProjection,
    "value",
  );
  const firstValue = readValue();
  assert.equal(readValue(), firstValue);
  assert.deepEqual(firstValue, { state: "value", value: "captured" });
  assert.equal(Object.isFrozen(firstValue), true);
  assert.equal(valueReads, 1);

  let failureReads = 0;
  const failureProjection = Object.create(null) as object;
  Object.defineProperty(failureProjection, "value", {
    enumerable: true,
    get: () => {
      failureReads += 1;
      throw new Error("value unavailable");
    },
  });
  const readFailure = captureLocalSupabasePropertyReader(
    failureProjection,
    "value",
  );
  const firstFailure = readFailure();
  assert.equal(readFailure(), firstFailure);
  assert.deepEqual(firstFailure, { state: "unavailable" });
  assert.equal(Object.isFrozen(firstFailure), true);
  assert.equal(failureReads, 1);
});

test("preserves prototype-backed dependencies and disposer recovery", async () => {
  const dependencyHarness = createHarness();
  const calls: string[] = [];
  class PrototypeDependencies implements LocalSupabaseStartDependencies {
    prepareSession(): LocalSupabaseSessionPreparation {
      calls.push("prepare");
      return dependencyHarness.preparation as LocalSupabaseSessionPreparation;
    }

    async verifyTopology(): Promise<LocalSupabaseTopologyVerification> {
      calls.push("verify");
      return ready;
    }
  }

  assert.deepEqual(await startLocalSupabase(new PrototypeDependencies()), {
    state: "ready",
  });
  assert.deepEqual(calls, ["prepare", "verify"]);
  assert.deepEqual(dependencyHarness.events, ["dispose"]);

  const sessionHarness = createHarness();
  let disposals = 0;
  class PrototypeSession {
    readonly runtime = sessionHarness.runtime;

    dispose(): boolean {
      disposals += 1;
      return true;
    }
  }
  const sessionDependencies = {
    ...sessionHarness.dependencies,
    prepareSession: () => ({ session: new PrototypeSession() }),
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(sessionDependencies), {
    failure: "session",
  });
  assert.equal(disposals, 1);
});

test("rejects Proxy-wrapped cleanup capabilities without enumeration", async () => {
  const outerHarness = createHarness();
  const outerTarget = { session: outerHarness.session };
  let outerEnumerations = 0;
  const outerPreparation = new Proxy(outerTarget, {
    ownKeys: (target) => {
      outerEnumerations += 1;
      Reflect.deleteProperty(target, "session");
      return ["session"];
    },
  });
  const outerDependencies = {
    ...outerHarness.dependencies,
    prepareSession: () => outerPreparation,
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(outerDependencies), {
    failure: "cleanup",
  });
  assert.equal(outerEnumerations, 0);
  assert.deepEqual(outerHarness.events, []);

  const innerHarness = createHarness();
  const innerTarget = {
    dispose: innerHarness.session.dispose,
    runtime: innerHarness.runtime,
  };
  let innerEnumerations = 0;
  const innerSession = new Proxy(innerTarget, {
    ownKeys: (target) => {
      innerEnumerations += 1;
      Reflect.deleteProperty(target, "dispose");
      return ["dispose", "runtime"];
    },
  });
  const innerDependencies = {
    ...innerHarness.dependencies,
    prepareSession: () => ({ session: innerSession }),
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(innerDependencies), {
    failure: "cleanup",
  });
  assert.equal(innerEnumerations, 0);
  assert.deepEqual(innerHarness.events, []);
});

test("does not acquire accessor-backed cleanup through a Proxy", async () => {
  const outerHarness = createHarness({ topologies: [ready] });
  let heldSession: unknown = outerHarness.session;
  let outerSessionReads = 0;
  let outerEnumerations = 0;
  const outerTarget = Object.create(null) as object;
  Object.defineProperty(outerTarget, "session", {
    enumerable: true,
    get: () => {
      outerSessionReads += 1;
      return heldSession;
    },
  });
  const outerPreparation = new Proxy(outerTarget, {
    ownKeys: () => {
      outerEnumerations += 1;
      heldSession = undefined;
      return ["session"];
    },
  });
  const outerDependencies = {
    ...outerHarness.dependencies,
    prepareSession: () => outerPreparation,
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(outerDependencies), {
    failure: "cleanup",
  });
  assert.equal(outerSessionReads, 0);
  assert.equal(outerEnumerations, 0);
  assert.deepEqual(outerHarness.events, []);

  const innerHarness = createHarness({ topologies: [ready] });
  let heldDispose: unknown = innerHarness.session.dispose;
  let innerDisposeReads = 0;
  let innerEnumerations = 0;
  const innerTarget = Object.create(null) as object;
  Object.defineProperties(innerTarget, {
    dispose: {
      enumerable: true,
      get: () => {
        innerDisposeReads += 1;
        return heldDispose;
      },
    },
    runtime: { enumerable: true, value: innerHarness.runtime },
  });
  const innerSession = new Proxy(innerTarget, {
    ownKeys: () => {
      innerEnumerations += 1;
      heldDispose = undefined;
      return ["dispose", "runtime"];
    },
  });
  const innerDependencies = {
    ...innerHarness.dependencies,
    prepareSession: () => ({ session: innerSession }),
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(innerDependencies), {
    failure: "cleanup",
  });
  assert.equal(innerDisposeReads, 0);
  assert.equal(innerEnumerations, 0);
  assert.deepEqual(innerHarness.events, []);
});

test("drains recognized nested fields before rejecting their parent", async () => {
  const missingDisposerHarness = createHarness();
  const missingDisposerDependencies = {
    ...missingDisposerHarness.dependencies,
    prepareSession: () => ({
      session: {
        runtime: {
          ...missingDisposerHarness.runtime,
          desktop: rejectedAccessorValue("nested runtime without disposer"),
        },
      },
    }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(missingDisposerDependencies),
    ),
    { failure: "cleanup" },
  );

  const invalidRuntimeHarness = createHarness();
  const invalidRuntimeDependencies = {
    ...invalidRuntimeHarness.dependencies,
    prepareSession: () => ({
      session: {
        ...invalidRuntimeHarness.session,
        runtime: {
          ...invalidRuntimeHarness.runtime,
          desktop: "invalid",
          docker: {
            ...invalidRuntimeHarness.runtime.docker,
            createNetwork: rejectedAccessorValue("nested Docker method"),
          },
        },
      },
    }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(invalidRuntimeDependencies),
    ),
    { failure: "session" },
  );
  assert.deepEqual(invalidRuntimeHarness.events, ["dispose"]);

  const resultHarness = createHarness();
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      runLocalSupabaseLifecycleOperation(
        async () => ready,
        () => ({
          cleanup: false,
          result: { failure: rejectedAccessorValue("nested result failure") },
        }),
        resultHarness.dependencies,
      ),
    ),
    { failure: "cleanup" },
  );
  assert.deepEqual(resultHarness.events, ["prepare", "dispose"]);
});

test("sinks rejected Promises thrown from projections and callbacks", async () => {
  const getterDependencies = Object.create(
    null,
  ) as LocalSupabaseStartDependencies;
  Object.defineProperties(getterDependencies, {
    prepareSession: {
      enumerable: true,
      get: () => {
        throw rejectedAccessorValue("thrown dependency getter");
      },
    },
    verifyTopology: { enumerable: true, value: async () => ready },
  });
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(getterDependencies),
    ),
    { failure: "session" },
  );

  const preparationDependencies = {
    prepareSession: () => {
      throw rejectedAccessorValue("thrown preparation callback");
    },
    verifyTopology: async () => ready,
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(preparationDependencies),
    ),
    { failure: "session" },
  );

  const topologyHarness = createHarness();
  const topologyDependencies = {
    ...topologyHarness.dependencies,
    verifyTopology: async () => {
      throw rejectedAccessorValue("thrown topology callback");
    },
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(topologyDependencies),
    ),
    { failure: "topology" },
  );
  assert.deepEqual(topologyHarness.events, ["prepare", "dispose"]);

  const enumerationHarness = createHarness();
  const topologyProjection = new Proxy(
    { state: "ready" },
    {
      ownKeys: () => {
        throw rejectedAccessorValue("thrown topology enumeration");
      },
    },
  );
  const enumerationDependencies = {
    ...enumerationHarness.dependencies,
    verifyTopology: async () => topologyProjection,
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(enumerationDependencies),
    ),
    { failure: "topology" },
  );
  assert.deepEqual(enumerationHarness.events, ["prepare", "dispose"]);

  const disposalHarness = createHarness({ topologies: [ready] });
  const disposalDependencies = {
    ...disposalHarness.dependencies,
    prepareSession: () => ({
      session: {
        ...disposalHarness.session,
        dispose: () => {
          throw rejectedAccessorValue("thrown disposal callback");
        },
      },
    }),
  } as unknown as LocalSupabaseStartDependencies;
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      startLocalSupabase(disposalDependencies),
    ),
    { failure: "cleanup" },
  );

  const operationHarness = createHarness();
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      runLocalSupabaseLifecycleOperation(
        async (context) => {
          context.runtime.docker.createNetwork();
          throw rejectedAccessorValue("thrown operation callback");
        },
        () => ({ cleanup: false, result: ready }),
        operationHarness.dependencies,
      ),
    ),
    { failure: "cleanup" },
  );
  assert.deepEqual(operationHarness.events, [
    "prepare",
    "create-network",
    "dispose",
  ]);

  const captureHarness = createHarness();
  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      runLocalSupabaseLifecycleOperation(
        async () => ready,
        () => {
          throw rejectedAccessorValue("thrown result capture callback");
        },
        captureHarness.dependencies,
      ),
    ),
    { failure: "cleanup" },
  );
  assert.deepEqual(captureHarness.events, ["prepare", "dispose"]);
});

test("never downgrades cleanup reported by a malformed operation envelope", async () => {
  const harness = createHarness();
  assert.deepEqual(
    await runLocalSupabaseLifecycleOperation(
      async () => ready,
      () => ({
        cleanup: true,
        extra: true,
        result: Object.freeze({ failure: "cleanup" as const }),
      }),
      harness.dependencies,
    ),
    { failure: "cleanup" },
  );
  assert.deepEqual(harness.events, ["prepare", "dispose"]);
});

test("never downgrades cleanup in a contradictory operation envelope", async () => {
  const harness = createHarness();
  assert.deepEqual(
    await runLocalSupabaseLifecycleOperation(
      async () => ready,
      () => ({
        cleanup: false,
        result: Object.freeze({ failure: "cleanup" as const }),
      }),
      harness.dependencies,
    ),
    { failure: "cleanup" },
  );
  assert.deepEqual(harness.events, ["prepare", "dispose"]);
});

test("rejects accessor-backed failure fields in operation results", async () => {
  const harness = createHarness();
  const result = Object.create(null) as object;
  Object.defineProperty(result, "failure", {
    set: () => undefined,
  });
  Object.freeze(result);

  assert.deepEqual(
    await runLocalSupabaseLifecycleOperation(
      async () => ready,
      () => ({ cleanup: false, result }),
      harness.dependencies,
    ),
    { failure: "cleanup" },
  );
  assert.deepEqual(harness.events, ["prepare", "dispose"]);
});

test("never returns an own or inherited thenable operation result", async () => {
  let thenCalls = 0;
  let thenReads = 0;
  const callableResult = Object.create(null) as object;
  Object.defineProperties(callableResult, {
    state: { enumerable: true, value: "ready" },
    then: {
      value: () => {
        thenCalls += 1;
        return rejectedAccessorValue("callable operation result");
      },
    },
  });
  Object.freeze(callableResult);

  const accessorResult = Object.create(null) as object;
  Object.defineProperties(accessorResult, {
    state: { enumerable: true, value: "ready" },
    then: {
      get: () => {
        thenReads += 1;
        return () => rejectedAccessorValue("accessor operation result");
      },
    },
  });
  Object.freeze(accessorResult);

  const inheritedPrototype = Object.freeze({
    then: () => {
      thenCalls += 1;
      return rejectedAccessorValue("inherited operation result");
    },
  });
  const inheritedResult = Object.freeze(
    Object.assign(Object.create(inheritedPrototype) as object, {
      state: "ready",
    }),
  );

  for (const result of [callableResult, accessorResult, inheritedResult]) {
    const harness = createHarness();
    assert.deepEqual(
      await runLocalSupabaseLifecycleOperation(
        async () => ready,
        () => ({ cleanup: false, result }),
        harness.dependencies,
      ),
      { failure: "cleanup" },
    );
    assert.deepEqual(harness.events, ["prepare", "dispose"]);
  }
  assert.equal(thenCalls, 0);
  assert.equal(thenReads, 0);
});

test("shields public async results from inherited then pollution", async () => {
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
    const earlyFailure = await startLocalSupabase(
      Object.freeze(
        Object.create(null) as object,
      ) as LocalSupabaseStartDependencies,
    );
    assert.deepEqual(earlyFailure, { failure: "session" });
    assertAsyncResultThenShield(earlyFailure);

    const safeTopology = { state: "ready" as const };
    Object.defineProperty(safeTopology, "then", { value: undefined });
    Object.freeze(safeTopology);
    const harness = createHarness();
    const dependencies = {
      ...harness.dependencies,
      verifyTopology: () => Promise.resolve(safeTopology),
    } as unknown as LocalSupabaseStartDependencies;
    const success = await startLocalSupabase(dependencies);
    assert.deepEqual(success, { state: "ready" });
    assertAsyncResultThenShield(success);
    assert.deepEqual(harness.events, ["prepare", "dispose"]);

    const malformedHarness = createHarness();
    const malformedDependencies = {
      ...malformedHarness.dependencies,
      verifyTopology: () => Promise.resolve(null),
    } as unknown as LocalSupabaseStartDependencies;
    const malformed = await startLocalSupabase(malformedDependencies);
    assert.deepEqual(malformed, { failure: "topology" });
    assertAsyncResultThenShield(malformed);
    assert.deepEqual(malformedHarness.events, ["prepare", "dispose"]);
    assert.equal(thenCalls, 0);
  } finally {
    if (originalThen === undefined) {
      Reflect.deleteProperty(Object.prototype, "then");
    } else {
      Object.defineProperty(Object.prototype, "then", originalThen);
    }
  }
});

test("shields a captured result before a disposer adds inherited then", async () => {
  const originalThen = Object.getOwnPropertyDescriptor(
    Object.prototype,
    "then",
  );
  const harness = createHarness();
  let thenCalls = 0;
  const dependencies = {
    ...harness.dependencies,
    prepareSession: () => {
      harness.events.push("prepare");
      return {
        session: {
          ...harness.session,
          dispose: () => {
            harness.events.push("dispose");
            Object.defineProperty(Object.prototype, "then", {
              configurable: true,
              value: (_resolve: unknown, reject: (reason: Error) => void) => {
                thenCalls += 1;
                reject(
                  new Error("credential-bearing post-disposal then rejection"),
                );
              },
            });
            return true;
          },
        },
      };
    },
  } as unknown as LocalSupabaseStartDependencies;
  try {
    const result = await runLocalSupabaseLifecycleOperation(
      async () => ready,
      () => ({ cleanup: false, result: ready }),
      dependencies,
    );
    assert.deepEqual(result, { state: "ready" });
    assertAsyncResultThenShield(result);
    assert.equal(thenCalls, 0);
    assert.deepEqual(harness.events, ["prepare", "dispose"]);
  } finally {
    if (originalThen === undefined) {
      Reflect.deleteProperty(Object.prototype, "then");
    } else {
      Object.defineProperty(Object.prototype, "then", originalThen);
    }
  }
});

test("never downgrades captured cleanup when nested result inspection throws", async () => {
  const harness = createHarness();
  const result = new Proxy(Object.freeze({ failure: "cleanup" as const }), {
    getPrototypeOf: () => {
      throw rejectedAccessorValue("nested cleanup result inspection");
    },
  });

  assert.deepEqual(
    await afterRejectedPromiseTurn(() =>
      runLocalSupabaseLifecycleOperation(
        async () => ready,
        () => ({ cleanup: true, result }),
        harness.dependencies,
      ),
    ),
    { failure: "cleanup" },
  );
  assert.deepEqual(harness.events, ["prepare", "dispose"]);
});

test("never lets identity drift downgrade cleanup uncertainty", async () => {
  const identity = createRepositoryFixture("cleanup-identity-drift");
  const session = Object.create(null) as object;
  Object.defineProperties(session, {
    dispose: {
      enumerable: true,
      get: () => {
        unlinkSync(path.join(identity.workdir, "package.json"));
        throw new Error("disposer unavailable");
      },
    },
    runtime: { enumerable: true, value: null },
  });
  const dependencies = {
    prepareSession: () => ({ session }),
    verifyTopology: async () => ready,
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(dependencies, identity), {
    failure: "cleanup",
  });
});

test("reports identity drift caused by otherwise successful disposal", async () => {
  const identity = createRepositoryFixture("dispose-identity-drift");
  const harness = createHarness({ identity, topologies: [ready] });
  const dependencies = {
    ...harness.dependencies,
    prepareSession: () => ({
      session: {
        ...harness.session,
        dispose: () => {
          unlinkSync(path.join(identity.workdir, "package.json"));
          return true;
        },
      },
    }),
  } as unknown as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(dependencies, identity), {
    failure: "identity",
  });
});

test("preserves identity failure immediately before the start mutation", async () => {
  const identity = createRepositoryFixture("pre-start-identity-drift");
  const harness = createHarness({ identity });
  let verifications = 0;
  const dependencies = {
    ...harness.dependencies,
    verifyTopology: async () => {
      verifications += 1;
      if (verifications === 2) {
        queueMicrotask(() =>
          queueMicrotask(() =>
            unlinkSync(path.join(identity.workdir, "package.json")),
          ),
        );
      }
      return absent;
    },
  } as LocalSupabaseStartDependencies;

  assert.deepEqual(await startLocalSupabase(dependencies, identity), {
    failure: "identity",
  });
  assert.deepEqual(harness.events, ["prepare", "create-network", "dispose"]);
});

test("rejects a session runtime for any other worktree identity", async () => {
  const harness = createHarness({
    identity: Object.freeze({
      ...localSupabaseIdentity,
      projectId: `${localSupabaseIdentity.projectId}-other`,
    }),
  });

  assert.deepEqual(await startLocalSupabase(harness.dependencies), {
    failure: "session",
  });
  assert.deepEqual(harness.events, ["prepare", "dispose"]);
});

test("rejects a non-canonical caller identity before acquiring a session", async () => {
  const harness = createHarness();
  const invalidIdentity = Object.freeze({
    ...localSupabaseIdentity,
    networkId: `${localSupabaseIdentity.networkId}-other`,
  });

  assert.deepEqual(
    await startLocalSupabase(harness.dependencies, invalidIdentity),
    { failure: "identity" },
  );
  assert.deepEqual(harness.events, []);
});

test("captures dependency callbacks once and invokes them with an inert receiver", async () => {
  const harness = createHarness({ topologies: [ready] });
  let prepareReads = 0;
  let verifierReads = 0;
  const receivers: unknown[] = [];
  const topologyRuntimes: LocalSupabaseTopologyRuntime[] = [];
  const dependencies = Object.create(null) as LocalSupabaseStartDependencies;
  Object.defineProperties(dependencies, {
    prepareSession: {
      enumerable: true,
      get: () => {
        prepareReads += 1;
        return function (this: unknown, identity: LocalSupabaseIdentity) {
          receivers.push(this);
          assert.deepEqual(identity, localSupabaseIdentity);
          assert.equal(Object.isFrozen(identity), true);
          return harness.preparation;
        };
      },
    },
    verifyTopology: {
      enumerable: true,
      get: () => {
        verifierReads += 1;
        return async function (
          this: unknown,
          runtime: LocalSupabaseTopologyRuntime,
        ) {
          receivers.push(this);
          topologyRuntimes.push(runtime);
          return ready;
        };
      },
    },
  });

  assert.deepEqual(await startLocalSupabase(dependencies), { state: "ready" });
  assert.equal(prepareReads, 1);
  assert.equal(verifierReads, 1);
  assert.equal(receivers.length, 2);
  assert.equal(receivers[0], receivers[1]);
  assert.equal(Object.getPrototypeOf(receivers[0] as object), null);
  assert.equal(topologyRuntimes.length, 1);
  const [topologyRuntime] = topologyRuntimes;
  assert.ok(topologyRuntime);
  assert.notEqual(topologyRuntime, harness.runtime);
  assert.equal(Object.isFrozen(topologyRuntime), true);
  assert.deepEqual(Object.keys(topologyRuntime).sort(), [
    "desktop",
    "docker",
    "identity",
  ]);
  assert.equal(Object.hasOwn(topologyRuntime, "runSupabase"), false);
  assert.notEqual(topologyRuntime.docker, harness.runtime.docker);
  assert.equal(Object.isFrozen(topologyRuntime.docker), true);
  assert.deepEqual(Object.keys(topologyRuntime.docker).sort(), [
    "inspectNetwork",
    "inspectProjectContainers",
  ]);
  assert.equal(Object.hasOwn(topologyRuntime.docker, "createNetwork"), false);
  assert.equal(
    Object.hasOwn(topologyRuntime.docker, "removeProjectContainers"),
    false,
  );
});

test("reads a topology projection once and returns a frozen exact result", async () => {
  const harness = createHarness();
  let stateReads = 0;
  const projection = Object.create(null) as { state: "ready" };
  Object.defineProperty(projection, "state", {
    enumerable: true,
    get: () => {
      stateReads += 1;
      return "ready";
    },
  });
  const dependencies = {
    ...harness.dependencies,
    verifyTopology: async () => projection,
  } as LocalSupabaseStartDependencies;

  const result = await startLocalSupabase(dependencies);
  assert.deepEqual(result, { state: "ready" });
  assert.deepEqual(Object.keys(result), ["state"]);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(stateReads, 1);
});
