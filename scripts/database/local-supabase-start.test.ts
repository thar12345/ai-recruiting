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
import type { LocalSupabaseSessionPreparation } from "./local-supabase-session.js";
import type { LocalSupabaseTopologyVerification } from "./local-supabase-topology.js";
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

test("does not start unless network creation returns exact true", async () => {
  const harness = createHarness({
    createNetwork: false,
    topologies: [absent, absent],
  });

  assert.deepEqual(await startLocalSupabase(harness.dependencies), {
    failure: "docker",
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
    { failure: "docker" },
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
        return async function (this: unknown) {
          receivers.push(this);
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
