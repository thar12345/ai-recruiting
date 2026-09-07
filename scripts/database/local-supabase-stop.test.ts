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
  stopLocalSupabase,
  type LocalSupabaseStopDependencies,
} from "./local-supabase-stop.js";
import type { LocalSupabaseSessionPreparation } from "./local-supabase-session.js";
import type { LocalSupabaseTopologyVerification } from "./local-supabase-topology.js";
import {
  resolveLocalSupabaseIdentity,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";

type SuppliedTopology = LocalSupabaseTopologyVerification | Error | unknown;

interface HarnessOptions {
  readonly dispose?: readonly (boolean | Error)[];
  readonly identity?: LocalSupabaseIdentity;
  readonly prepareFailure?: LocalSupabaseSessionPreparation;
  readonly removeNetwork?: unknown;
  readonly removeProjectContainers?: unknown;
  readonly topologies?: readonly SuppliedTopology[];
}

const absent = Object.freeze({ state: "absent" as const });
const ready = Object.freeze({ state: "ready" as const });
const unsafe = Object.freeze({ state: "unsafe" as const });
const fixtureRoot = mkdtempSync(
  path.join(realpathSync.native(tmpdir()), "provena-stop-tests-"),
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

let fixtureSequence = 0;

function nextIdentity(): LocalSupabaseIdentity {
  fixtureSequence += 1;
  return createRepositoryFixture(`fixture-${fixtureSequence}`);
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
  const identity = options.identity ?? nextIdentity();
  const suppliedTopologies = [...(options.topologies ?? [ready, absent])];
  const disposeResults = [...(options.dispose ?? [true])];
  const runtime = Object.freeze({
    desktop: true,
    docker: Object.freeze({
      createNetwork: (): never => {
        events.push("create-network");
        throw new Error("stop must not create a Docker network");
      },
      inspectNetwork: () => ({ failure: "docker" as const }),
      inspectProjectContainers: () => ({ failure: "docker" as const }),
      removeNetwork: (): boolean => {
        events.push("remove-network");
        if (options.removeNetwork instanceof Error) throw options.removeNetwork;
        return (options.removeNetwork ?? true) as boolean;
      },
      removeProjectContainers: (): boolean => {
        events.push("remove-containers");
        if (options.removeProjectContainers instanceof Error) {
          throw options.removeProjectContainers;
        }
        return (options.removeProjectContainers ?? true) as boolean;
      },
    }),
    identity,
    runSupabase: (operation: string): never => {
      events.push(`run:${operation}`);
      throw new Error("stop must not invoke the Supabase CLI");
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
      events.push(`verify:${topologyLabel(next)}`);
      if (next instanceof Error) throw next;
      if (next === undefined)
        throw new Error("unexpected topology verification");
      return next as LocalSupabaseTopologyVerification;
    },
  } satisfies LocalSupabaseStopDependencies);
  return { dependencies, events, identity };
}

test("stops a ready topology through exact-container removal", async () => {
  const harness = createHarness();

  const result = await stopLocalSupabase(
    harness.dependencies,
    harness.identity,
  );

  assert.deepEqual(result, { state: "absent" });
  assert.equal(Object.isFrozen(result), true);
  assertAsyncResultThenShield(result);
  assert.deepEqual(harness.events, [
    "prepare",
    "verify:ready",
    "remove-containers",
    "verify:absent",
    "remove-network",
    "dispose",
  ]);
});

test("removes an exact-owned unsafe topology through the same boundary", async () => {
  const harness = createHarness({ topologies: [unsafe, absent] });

  assert.deepEqual(
    await stopLocalSupabase(harness.dependencies, harness.identity),
    { state: "absent" },
  );
  assert.deepEqual(harness.events, [
    "prepare",
    "verify:unsafe",
    "remove-containers",
    "verify:absent",
    "remove-network",
    "dispose",
  ]);
});

test("treats a stable absent topology as idempotent", async () => {
  const harness = createHarness({ topologies: [absent] });

  assert.deepEqual(
    await stopLocalSupabase(harness.dependencies, harness.identity),
    { state: "absent" },
  );
  assert.deepEqual(harness.events, [
    "prepare",
    "verify:absent",
    "remove-network",
    "dispose",
  ]);
});

test("uses verified absence instead of the removal return value", async (t) => {
  for (const [name, suppliedRemoval] of [
    ["false", () => false],
    ["throwing", () => new Error("credential-bearing Docker removal failure")],
    [
      "rejected Promise",
      () =>
        Promise.reject(
          new Error("credential-bearing Docker removal rejection"),
        ),
    ],
  ] as const) {
    await t.test(name, async () => {
      const harness = createHarness({
        removeProjectContainers: suppliedRemoval(),
      });
      assert.deepEqual(
        await stopLocalSupabase(harness.dependencies, harness.identity),
        { state: "absent" },
      );
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.deepEqual(harness.events, [
        "prepare",
        "verify:ready",
        "remove-containers",
        "verify:absent",
        "remove-network",
        "dispose",
      ]);
    });
  }
});

test("keeps a proven stop successful when the network is not released", async (t) => {
  for (const [name, suppliedRelease] of [
    ["false", () => false],
    ["non-boolean", () => "released"],
    ["throwing", () => new Error("credential-bearing network removal failure")],
    [
      "rejected Promise",
      () =>
        Promise.reject(
          new Error("credential-bearing network removal rejection"),
        ),
    ],
  ] as const) {
    await t.test(name, async () => {
      const harness = createHarness({ removeNetwork: suppliedRelease() });
      assert.deepEqual(
        await stopLocalSupabase(harness.dependencies, harness.identity),
        { state: "absent" },
      );
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.deepEqual(harness.events, [
        "prepare",
        "verify:ready",
        "remove-containers",
        "verify:absent",
        "remove-network",
        "dispose",
      ]);
    });
  }
});

test("never mutates after an initial topology failure", async (t) => {
  for (const [name, topology, expected] of [
    ["docker", Object.freeze({ failure: "docker" as const }), "docker"],
    ["identity", Object.freeze({ failure: "identity" as const }), "identity"],
    ["topology", Object.freeze({ failure: "topology" as const }), "topology"],
    ["rejected", new Error("credential-bearing topology failure"), "topology"],
    ["malformed", null, "topology"],
  ] as const) {
    await t.test(name, async () => {
      const harness = createHarness({ topologies: [topology] });
      assert.deepEqual(
        await stopLocalSupabase(harness.dependencies, harness.identity),
        { failure: expected },
      );
      assert.deepEqual(harness.events, [
        "prepare",
        `verify:${topologyLabel(topology)}`,
        "dispose",
      ]);
    });
  }
});

test("recovers an exact-owned stack when host probing is unavailable", async () => {
  const harness = createHarness({
    topologies: [Object.freeze({ failure: "probe" as const }), absent],
  });

  assert.deepEqual(
    await stopLocalSupabase(harness.dependencies, harness.identity),
    { state: "absent" },
  );
  assert.deepEqual(harness.events, [
    "prepare",
    "verify:probe",
    "remove-containers",
    "verify:absent",
    "remove-network",
    "dispose",
  ]);
});

test("reports cleanup unless the post-mutation topology is absent", async (t) => {
  for (const [name, topology] of [
    ["ready", ready],
    ["unsafe", unsafe],
    ["docker", Object.freeze({ failure: "docker" as const })],
    ["identity", Object.freeze({ failure: "identity" as const })],
    ["probe", Object.freeze({ failure: "probe" as const })],
    ["topology", Object.freeze({ failure: "topology" as const })],
    ["rejected", new Error("credential-bearing final topology failure")],
    ["malformed", null],
  ] as const) {
    await t.test(name, async () => {
      const harness = createHarness({ topologies: [ready, topology] });
      assert.deepEqual(
        await stopLocalSupabase(harness.dependencies, harness.identity),
        { failure: "cleanup" },
      );
      assert.deepEqual(harness.events, [
        "prepare",
        "verify:ready",
        "remove-containers",
        `verify:${topologyLabel(topology)}`,
        "dispose",
      ]);
    });
  }
});

test("retries session disposal and lets cleanup uncertainty dominate", async () => {
  const recovered = createHarness({ dispose: [false, true] });
  assert.deepEqual(
    await stopLocalSupabase(recovered.dependencies, recovered.identity),
    { state: "absent" },
  );
  assert.deepEqual(recovered.events.slice(-2), ["dispose", "dispose"]);

  const uncertain = createHarness({ dispose: [false, false] });
  assert.deepEqual(
    await stopLocalSupabase(uncertain.dependencies, uncertain.identity),
    { failure: "cleanup" },
  );
  assert.deepEqual(uncertain.events.slice(-2), ["dispose", "dispose"]);
});

test("does not mutate when worktree identity changes during verification", async () => {
  const identity = nextIdentity();
  const harness = createHarness({ identity, topologies: [ready] });
  const dependencies = {
    ...harness.dependencies,
    verifyTopology: async (): Promise<LocalSupabaseTopologyVerification> => {
      harness.events.push("verify:ready");
      unlinkSync(path.join(identity.workdir, "supabase", "config.toml"));
      return ready;
    },
  } satisfies LocalSupabaseStopDependencies;

  assert.deepEqual(await stopLocalSupabase(dependencies, identity), {
    failure: "identity",
  });
  assert.deepEqual(harness.events, ["prepare", "verify:ready", "dispose"]);
});

test("passes through session acquisition failures without inspecting topology", async () => {
  const harness = createHarness({
    prepareFailure: Object.freeze({ failure: "busy" }),
  });

  assert.deepEqual(
    await stopLocalSupabase(harness.dependencies, harness.identity),
    { failure: "busy" },
  );
  assert.deepEqual(harness.events, ["prepare"]);
});

test("shields stop results from inherited then pollution", async () => {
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
    const suppliedAbsent = { state: "absent" as const };
    Object.defineProperty(suppliedAbsent, "then", { value: undefined });
    Object.freeze(suppliedAbsent);
    const harness = createHarness({ topologies: [suppliedAbsent] });

    const result = await stopLocalSupabase(
      harness.dependencies,
      harness.identity,
    );
    assert.deepEqual(result, { state: "absent" });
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
