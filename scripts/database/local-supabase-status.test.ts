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
  statusLocalSupabase,
  type LocalSupabaseStatusDependencies,
} from "./local-supabase-status.js";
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
  readonly dispose?: readonly (boolean | Error)[];
  readonly identity?: LocalSupabaseIdentity;
  readonly prepareFailure?: LocalSupabaseSessionPreparation;
  readonly topology?: unknown;
}

const fixtureRoot = mkdtempSync(
  path.join(realpathSync.native(tmpdir()), "provena-status-tests-"),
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
  const topologyRuntimes: LocalSupabaseTopologyRuntime[] = [];
  const identity = options.identity ?? nextIdentity();
  const disposeResults = [...(options.dispose ?? [true])];
  const suppliedTopology = Object.hasOwn(options, "topology")
    ? options.topology
    : Object.freeze({ state: "ready" as const });
  const runtime = Object.freeze({
    desktop: true,
    docker: Object.freeze({
      createNetwork: (): never => {
        events.push("create-network");
        throw new Error("status must not create a Docker network");
      },
      inspectNetwork: () => ({ failure: "docker" as const }),
      inspectProjectContainers: () => ({ failure: "docker" as const }),
      removeNetwork: (): never => {
        events.push("remove-network");
        throw new Error("status must not remove the Docker network");
      },
      removeProjectContainers: (): never => {
        events.push("remove-containers");
        throw new Error("status must not remove Docker containers");
      },
    }),
    identity,
    runSupabase: (operation: string): never => {
      events.push(`run:${operation}`);
      throw new Error("status must not invoke the Supabase CLI");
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
      runtime: LocalSupabaseTopologyRuntime,
    ): Promise<LocalSupabaseTopologyVerification> => {
      topologyRuntimes.push(runtime);
      events.push(`verify:${topologyLabel(suppliedTopology)}`);
      if (suppliedTopology instanceof Error) throw suppliedTopology;
      return suppliedTopology as LocalSupabaseTopologyVerification;
    },
  } satisfies LocalSupabaseStatusDependencies);
  return { dependencies, events, identity, topologyRuntimes };
}

test("reports each exact topology state without mutation or CLI access", async (t) => {
  for (const topologyState of ["absent", "ready", "unsafe"] as const) {
    await t.test(topologyState, async () => {
      const harness = createHarness({
        topology: Object.freeze({ state: topologyState }),
      });

      const result = await statusLocalSupabase(
        harness.dependencies,
        harness.identity,
      );

      assert.deepEqual(result, { state: topologyState });
      assert.equal(Object.isFrozen(result), true);
      assertAsyncResultThenShield(result);
      assert.deepEqual(harness.events, [
        "prepare",
        `verify:${topologyState}`,
        "dispose",
      ]);
    });
  }
});

test("gives the status verifier only an exact read-only runtime", async () => {
  const harness = createHarness();
  assert.deepEqual(
    await statusLocalSupabase(harness.dependencies, harness.identity),
    { state: "ready" },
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
  assert.equal(Object.hasOwn(runtime.docker, "createNetwork"), false);
  assert.equal(Object.hasOwn(runtime.docker, "removeProjectContainers"), false);
});

test("passes through exact verifier failures without mutation", async (t) => {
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
        await statusLocalSupabase(harness.dependencies, harness.identity),
        { failure: topologyFailure },
      );
      assert.deepEqual(harness.events, [
        "prepare",
        `verify:${topologyFailure}`,
        "dispose",
      ]);
    });
  }
});

test("rejects non-native verifier thenables without invoking them", async () => {
  let thenCalls = 0;
  const thenable = Object.freeze({
    then: () => {
      thenCalls += 1;
    },
  });
  const harness = createHarness();
  const dependencies = {
    ...harness.dependencies,
    verifyTopology: () => {
      harness.events.push("verify:thenable");
      return thenable;
    },
  } as unknown as LocalSupabaseStatusDependencies;

  assert.deepEqual(await statusLocalSupabase(dependencies, harness.identity), {
    failure: "topology",
  });
  assert.equal(thenCalls, 0);
  assert.deepEqual(harness.events, ["prepare", "verify:thenable", "dispose"]);
});

test("maps rejected and malformed verifier results to topology", async (t) => {
  for (const [name, topology] of [
    ["rejected", new Error("credential-bearing status rejection")],
    ["null", null],
    ["unexpected state", Object.freeze({ state: "foreign" })],
    ["extra field", Object.freeze({ extra: true, state: "ready" })],
  ] as const) {
    await t.test(name, async () => {
      const harness = createHarness({ topology });
      assert.deepEqual(
        await statusLocalSupabase(harness.dependencies, harness.identity),
        { failure: "topology" },
      );
      assert.deepEqual(harness.events, [
        "prepare",
        `verify:${topologyLabel(topology)}`,
        "dispose",
      ]);
    });
  }
});

test("retries disposal and reports cleanup if the read lock cannot close", async () => {
  const recovered = createHarness({ dispose: [false, true] });
  assert.deepEqual(
    await statusLocalSupabase(recovered.dependencies, recovered.identity),
    { state: "ready" },
  );
  assert.deepEqual(recovered.events.slice(-2), ["dispose", "dispose"]);

  const uncertain = createHarness({ dispose: [false, false] });
  assert.deepEqual(
    await statusLocalSupabase(uncertain.dependencies, uncertain.identity),
    { failure: "cleanup" },
  );
  assert.deepEqual(uncertain.events.slice(-2), ["dispose", "dispose"]);

  const failedRead = createHarness({
    dispose: [false, false],
    topology: Object.freeze({ failure: "probe" }),
  });
  assert.deepEqual(
    await statusLocalSupabase(failedRead.dependencies, failedRead.identity),
    { failure: "cleanup" },
  );
});

test("reports identity drift discovered during verification", async () => {
  const identity = nextIdentity();
  const harness = createHarness({ identity });
  const dependencies = {
    ...harness.dependencies,
    verifyTopology: async (): Promise<LocalSupabaseTopologyVerification> => {
      harness.events.push("verify:ready");
      unlinkSync(path.join(identity.workdir, "supabase", "config.toml"));
      return Object.freeze({ state: "ready" });
    },
  } satisfies LocalSupabaseStatusDependencies;

  assert.deepEqual(await statusLocalSupabase(dependencies, identity), {
    failure: "identity",
  });
  assert.deepEqual(harness.events, ["prepare", "verify:ready", "dispose"]);
});

test("passes through session acquisition failures without a status read", async () => {
  const harness = createHarness({
    prepareFailure: Object.freeze({ failure: "busy" }),
  });

  assert.deepEqual(
    await statusLocalSupabase(harness.dependencies, harness.identity),
    { failure: "busy" },
  );
  assert.deepEqual(harness.events, ["prepare"]);
});

test("shields status results from inherited then pollution", async () => {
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

    const result = await statusLocalSupabase(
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
