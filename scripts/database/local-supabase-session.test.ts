import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";

import type { LocalSupabaseLifecycleLockAcquisition } from "./local-supabase-lock.js";
import {
  prepareLocalSupabaseSession,
  type LocalSupabaseSessionDependencies,
  type LocalSupabaseSessionPreparation,
  type PreparedLocalSupabaseSession,
} from "./local-supabase-session.js";
import {
  resolveLocalSupabaseIdentity,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";
import type {
  LocalSupabaseRuntimePreparation,
  LocalSupabaseSpawnResult,
  PreparedLocalSupabaseRuntime,
} from "./supabase-runtime.js";

type UnknownOperation = () => unknown;

function createRepositoryFixture(t: TestContext): LocalSupabaseIdentity {
  const root = mkdtempSync(path.join(tmpdir(), "provena-session-repository-"));
  mkdirSync(path.join(root, "supabase"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), '{"name":"provena-os"}\n');
  writeFileSync(
    path.join(root, "supabase", "config.toml"),
    'project_id = "provena-os"\n',
  );
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return resolveLocalSupabaseIdentity(root);
}

function assertPrepared(
  preparation: LocalSupabaseSessionPreparation,
): asserts preparation is { readonly session: PreparedLocalSupabaseSession } {
  assert.equal("session" in preparation, true);
}

function commandResult(stdout = "runtime output"): LocalSupabaseSpawnResult {
  return { signal: null, status: 0, stdout };
}

function runtimeFixture(
  identity: LocalSupabaseIdentity,
  dispose: UnknownOperation = () => true,
): PreparedLocalSupabaseRuntime {
  return {
    desktop: false,
    dispose: dispose as () => boolean,
    docker: {
      createNetwork: () => true,
      inspectNetwork: () => ({ state: "absent" }),
      inspectProjectContainers: () => ({ state: "absent" }),
      removeNetwork: () => true,
      removeProjectContainers: () => true,
    },
    identity,
    runSupabase: () => commandResult(),
  };
}

function dependencies(
  acquireLock: (
    identity: LocalSupabaseIdentity,
  ) => LocalSupabaseLifecycleLockAcquisition,
  prepareRuntime: (
    identity: LocalSupabaseIdentity,
  ) => LocalSupabaseRuntimePreparation,
): LocalSupabaseSessionDependencies {
  return { acquireLock, prepareRuntime };
}

function sequencedOperation(
  events: string[],
  name: string,
  outcomes: readonly unknown[],
): UnknownOperation {
  let index = 0;
  return () => {
    events.push(name);
    const outcome = outcomes[Math.min(index, outcomes.length - 1)];
    index += 1;
    if (outcome instanceof Error) throw outcome;
    return outcome;
  };
}

test("owns one frozen identity, runtime facade, and exact cleanup order", (t) => {
  const resolved = createRepositoryFixture(t);
  const callerIdentity = { ...resolved };
  const events: string[] = [];
  const dependencyReads = { acquireLock: 0, prepareRuntime: 0 };
  const lockReads = { release: 0 };
  const runtimeReads = {
    desktop: 0,
    dispose: 0,
    docker: 0,
    identity: 0,
    runSupabase: 0,
  };
  const dockerReads = {
    createNetwork: 0,
    inspectNetwork: 0,
    inspectProjectContainers: 0,
    removeNetwork: 0,
    removeProjectContainers: 0,
  };
  let dependencyReceiverIsInert = true;
  let lockReceiverIsExact = true;
  let runtimeReceiverIsExact = true;
  let dockerReceiverIsExact = true;
  const passedIdentities: LocalSupabaseIdentity[] = [];

  const lock = {} as { readonly release: () => boolean };
  let selectedRelease = function (this: unknown): boolean {
    lockReceiverIsExact = lockReceiverIsExact && this === lock;
    events.push("lock:release");
    return true;
  };
  Object.defineProperty(lock, "release", {
    enumerable: true,
    get: () => {
      lockReads.release += 1;
      return selectedRelease;
    },
  });

  const dockerMethods = {
    createNetwork(this: unknown) {
      dockerReceiverIsExact = dockerReceiverIsExact && this === docker;
      events.push("docker:create");
      return true;
    },
    inspectNetwork(this: unknown) {
      dockerReceiverIsExact = dockerReceiverIsExact && this === docker;
      events.push("docker:network");
      return { state: "absent" as const };
    },
    inspectProjectContainers(this: unknown) {
      dockerReceiverIsExact = dockerReceiverIsExact && this === docker;
      events.push("docker:containers");
      return { state: "absent" as const };
    },
    removeNetwork(this: unknown) {
      dockerReceiverIsExact = dockerReceiverIsExact && this === docker;
      events.push("docker:remove-network");
      return true;
    },
    removeProjectContainers(this: unknown) {
      dockerReceiverIsExact = dockerReceiverIsExact && this === docker;
      events.push("docker:remove");
      return true;
    },
  };
  const docker = {} as PreparedLocalSupabaseRuntime["docker"];
  for (const name of [
    "createNetwork",
    "inspectNetwork",
    "inspectProjectContainers",
    "removeNetwork",
    "removeProjectContainers",
  ] as const) {
    Object.defineProperty(docker, name, {
      enumerable: true,
      get: () => {
        dockerReads[name] += 1;
        return dockerMethods[name];
      },
    });
  }

  const runtimeMethods = {
    dispose(this: unknown) {
      runtimeReceiverIsExact = runtimeReceiverIsExact && this === runtime;
      events.push("runtime:dispose");
      return true;
    },
    runSupabase(this: unknown) {
      runtimeReceiverIsExact = runtimeReceiverIsExact && this === runtime;
      events.push("runtime:run");
      return commandResult();
    },
  };
  const runtime = {} as PreparedLocalSupabaseRuntime;
  for (const [name, value] of [
    ["desktop", true],
    ["dispose", runtimeMethods.dispose],
    ["docker", docker],
    ["identity", resolved],
    ["runSupabase", runtimeMethods.runSupabase],
  ] as const) {
    Object.defineProperty(runtime, name, {
      enumerable: true,
      get: () => {
        runtimeReads[name] += 1;
        return value;
      },
    });
  }

  let selectedAcquire = function (
    this: unknown,
    identity: LocalSupabaseIdentity,
  ): LocalSupabaseLifecycleLockAcquisition {
    dependencyReceiverIsInert =
      dependencyReceiverIsInert &&
      typeof this === "object" &&
      this !== null &&
      Object.getPrototypeOf(this) === null &&
      Object.isFrozen(this);
    passedIdentities.push(identity);
    events.push("acquire");
    return { lock };
  };
  let selectedPrepare = function (
    this: unknown,
    identity: LocalSupabaseIdentity,
  ): LocalSupabaseRuntimePreparation {
    dependencyReceiverIsInert =
      dependencyReceiverIsInert &&
      typeof this === "object" &&
      this !== null &&
      Object.getPrototypeOf(this) === null &&
      Object.isFrozen(this);
    passedIdentities.push(identity);
    events.push("prepare");
    return { runtime };
  };
  const supplied = {} as LocalSupabaseSessionDependencies;
  for (const name of ["acquireLock", "prepareRuntime"] as const) {
    Object.defineProperty(supplied, name, {
      get: () => {
        dependencyReads[name] += 1;
        return name === "acquireLock" ? selectedAcquire : selectedPrepare;
      },
    });
  }

  const preparation = prepareLocalSupabaseSession(supplied, callerIdentity);
  assertPrepared(preparation);
  selectedAcquire = () => {
    throw new Error("replacement acquire must remain unreachable");
  };
  selectedPrepare = () => {
    throw new Error("replacement prepare must remain unreachable");
  };
  selectedRelease = () => {
    throw new Error("replacement release must remain unreachable");
  };
  callerIdentity.networkId = "mutated-network";
  callerIdentity.projectId = "mutated-project";
  callerIdentity.workdir = path.parse(resolved.workdir).root;

  assert.deepEqual(events, ["acquire", "prepare"]);
  assert.equal(Object.isFrozen(preparation), true);
  assert.equal(Object.isFrozen(preparation.session), true);
  assert.equal(Object.isFrozen(preparation.session.runtime), true);
  assert.equal(Object.isFrozen(preparation.session.runtime.docker), true);
  assert.equal(Object.isFrozen(preparation.session.runtime.identity), true);
  assert.equal("dispose" in preparation.session.runtime, false);
  assert.equal(preparation.session.runtime.identity.workdir, resolved.workdir);
  assert.equal(passedIdentities.length, 2);
  assert.equal(passedIdentities[0], passedIdentities[1]);
  assert.equal(Object.isFrozen(passedIdentities[0]), true);
  assert.deepEqual(dependencyReads, { acquireLock: 1, prepareRuntime: 1 });
  assert.deepEqual(lockReads, { release: 1 });
  assert.deepEqual(runtimeReads, {
    desktop: 1,
    dispose: 1,
    docker: 1,
    identity: 1,
    runSupabase: 1,
  });
  assert.deepEqual(dockerReads, {
    createNetwork: 1,
    inspectNetwork: 1,
    inspectProjectContainers: 1,
    removeNetwork: 1,
    removeProjectContainers: 1,
  });

  assert.equal(preparation.session.runtime.desktop, true);
  assert.equal(preparation.session.runtime.runSupabase("status").status, 0);
  assert.deepEqual(preparation.session.runtime.docker.inspectNetwork(), {
    state: "absent",
  });
  assert.deepEqual(
    preparation.session.runtime.docker.inspectProjectContainers(),
    { state: "absent" },
  );
  assert.equal(preparation.session.runtime.docker.createNetwork(), true);
  assert.equal(preparation.session.runtime.docker.removeNetwork(), true);
  assert.equal(
    preparation.session.runtime.docker.removeProjectContainers(),
    true,
  );
  assert.equal(preparation.session.dispose(), true);
  assert.equal(preparation.session.dispose(), true);
  assert.deepEqual(events, [
    "acquire",
    "prepare",
    "runtime:run",
    "docker:network",
    "docker:containers",
    "docker:create",
    "docker:remove-network",
    "docker:remove",
    "runtime:dispose",
    "lock:release",
  ]);
  const eventCount = events.length;
  assert.equal(preparation.session.runtime.runSupabase("status").status, null);
  assert.deepEqual(preparation.session.runtime.docker.inspectNetwork(), {
    failure: "docker",
  });
  assert.deepEqual(
    preparation.session.runtime.docker.inspectProjectContainers(),
    { failure: "docker" },
  );
  assert.equal(preparation.session.runtime.docker.createNetwork(), false);
  assert.equal(preparation.session.runtime.docker.removeNetwork(), false);
  assert.equal(
    preparation.session.runtime.docker.removeProjectContainers(),
    false,
  );
  assert.equal(events.length, eventCount);
  assert.equal(dependencyReceiverIsInert, true);
  assert.equal(lockReceiverIsExact, true);
  assert.equal(runtimeReceiverIsExact, true);
  assert.equal(dockerReceiverIsExact, true);
});

test("fails closed on unavailable and malformed lock acquisitions", async (t) => {
  for (const [name, acquisition, expected, releaseCalls] of [
    ["busy", { failure: "busy" }, "busy", 0],
    ["lock", { failure: "lock" }, "lock", 0],
    ["invalid failure", { failure: "foreign" }, "lock", 0],
    ["null", null, "lock", 0],
    [
      "contradictory with releasable lock",
      { failure: "busy", lock: { release: () => true } },
      "lock",
      1,
    ],
    [
      "contradictory with uncertain lock",
      { failure: "busy", lock: { release: () => false } },
      "cleanup",
      2,
    ],
    [
      "lock with extra field",
      { lock: { metadata: true, release: () => true } },
      "lock",
      1,
    ],
  ] as const) {
    await t.test(name, (t) => {
      const identity = createRepositoryFixture(t);
      let prepared = 0;
      let releases = 0;
      const value =
        typeof acquisition === "object" &&
        acquisition !== null &&
        "lock" in acquisition
          ? {
              ...acquisition,
              lock: {
                ...acquisition.lock,
                release: () => {
                  releases += 1;
                  return acquisition.lock.release();
                },
              },
            }
          : acquisition;
      const result = prepareLocalSupabaseSession(
        dependencies(
          () => value as LocalSupabaseLifecycleLockAcquisition,
          () => {
            prepared += 1;
            return { runtime: runtimeFixture(identity) };
          },
        ),
        identity,
      );
      assert.deepEqual(result, { failure: expected });
      assert.equal(Object.isFrozen(result), true);
      assert.equal(prepared, 0);
      assert.equal(releases, releaseCalls);
    });
  }

  await t.test("non-enumerable release capability", (t) => {
    const identity = createRepositoryFixture(t);
    let releases = 0;
    const lock = {} as { readonly release: () => boolean };
    Object.defineProperty(lock, "release", {
      value: () => {
        releases += 1;
        return true;
      },
    });
    const result = prepareLocalSupabaseSession(
      dependencies(
        () => ({ lock }),
        () => ({ runtime: runtimeFixture(identity) }),
      ),
      identity,
    );
    assert.deepEqual(result, { failure: "lock" });
    assert.equal(releases, 1);
  });

  await t.test("throwing acquisition", (t) => {
    const identity = createRepositoryFixture(t);
    let prepared = 0;
    const result = prepareLocalSupabaseSession(
      dependencies(
        () => {
          throw new Error("sensitive lock failure");
        },
        () => {
          prepared += 1;
          return { runtime: runtimeFixture(identity) };
        },
      ),
      identity,
    );
    assert.deepEqual(result, { failure: "lock" });
    assert.equal(prepared, 0);
  });
});

test("preserves exact runtime failures only after proving lock cleanup", async (t) => {
  for (const runtimeFailure of [
    "docker",
    "environment",
    "executable",
    "home",
    "identity",
  ] as const) {
    await t.test(runtimeFailure, (t) => {
      const identity = createRepositoryFixture(t);
      let releases = 0;
      const result = prepareLocalSupabaseSession(
        dependencies(
          () => ({
            lock: {
              release: () => {
                releases += 1;
                return true;
              },
            },
          }),
          () => ({ failure: runtimeFailure }),
        ),
        identity,
      );
      assert.deepEqual(result, { failure: runtimeFailure });
      assert.equal(releases, 1);
    });
  }

  for (const [name, outcomes, expected] of [
    ["transient false", [false, true], "docker"],
    ["transient throw", [new Error("sensitive"), true], "docker"],
    ["persistent false", [false, false], "cleanup"],
    ["non-boolean", [{}, {}], "cleanup"],
  ] as const) {
    await t.test(name, (t) => {
      const identity = createRepositoryFixture(t);
      const events: string[] = [];
      const release = sequencedOperation(events, "release", outcomes);
      const result = prepareLocalSupabaseSession(
        dependencies(
          () => ({ lock: { release: release as () => boolean } }),
          () => ({ failure: "docker" }),
        ),
        identity,
      );
      assert.deepEqual(result, { failure: expected });
      assert.equal(events.length, 2);
    });
  }
});

test("cleans malformed or mismatched runtime results before returning", async (t) => {
  for (const name of [
    "throw",
    "null",
    "unknown failure",
    "contradictory",
    "mismatched identity",
    "missing disposer",
    "missing docker method",
  ] as const) {
    await t.test(name, (t) => {
      const identity = createRepositoryFixture(t);
      const otherIdentity = createRepositoryFixture(t);
      const events: string[] = [];
      const runtime = runtimeFixture(identity, () => {
        events.push("dispose");
        return true;
      });
      let value: unknown;
      switch (name) {
        case "throw":
          value = new Error("throw");
          break;
        case "null":
          value = null;
          break;
        case "unknown failure":
          value = { failure: "foreign" };
          break;
        case "contradictory":
          value = { failure: "docker", runtime };
          break;
        case "mismatched identity":
          value = { runtime: { ...runtime, identity: otherIdentity } };
          break;
        case "missing disposer":
          value = { runtime: { ...runtime, dispose: undefined } };
          break;
        case "missing docker method":
          value = {
            runtime: {
              ...runtime,
              docker: { ...runtime.docker, inspectNetwork: undefined },
            },
          };
          break;
      }
      const result = prepareLocalSupabaseSession(
        dependencies(
          () => ({
            lock: {
              release: () => {
                events.push("release");
                return true;
              },
            },
          }),
          () => {
            if (value instanceof Error) throw value;
            return value as LocalSupabaseRuntimePreparation;
          },
        ),
        identity,
      );
      assert.deepEqual(result, { failure: "session" });
      assert.equal(events.at(-1), "release");
      if (
        name === "contradictory" ||
        name === "mismatched identity" ||
        name === "missing docker method"
      ) {
        assert.deepEqual(events, ["dispose", "release"]);
      } else {
        assert.deepEqual(events, ["release"]);
      }
    });
  }

  await t.test("cleanup uncertainty overrides malformed runtime", (t) => {
    const identity = createRepositoryFixture(t);
    const events: string[] = [];
    const runtime = runtimeFixture(
      identity,
      sequencedOperation(events, "dispose", [false, false]),
    );
    const release = sequencedOperation(events, "release", [false, false]);
    const result = prepareLocalSupabaseSession(
      dependencies(
        () => ({ lock: { release: release as () => boolean } }),
        () =>
          ({ failure: "docker", runtime }) as LocalSupabaseRuntimePreparation,
      ),
      identity,
    );
    assert.deepEqual(result, { failure: "cleanup" });
    assert.deepEqual(events, ["dispose", "dispose", "release", "release"]);
  });
});

test("revalidates identity after every composition boundary", async (t) => {
  await t.test("after dependency snapshot", (t) => {
    const identity = createRepositoryFixture(t);
    let acquireCalls = 0;
    const supplied = {} as LocalSupabaseSessionDependencies;
    Object.defineProperties(supplied, {
      acquireLock: {
        get: () => {
          rmSync(path.join(identity.workdir, "package.json"));
          return () => {
            acquireCalls += 1;
            return { failure: "lock" as const };
          };
        },
      },
      prepareRuntime: {
        get: () => () => ({ failure: "docker" as const }),
      },
    });
    assert.deepEqual(prepareLocalSupabaseSession(supplied, identity), {
      failure: "identity",
    });
    assert.equal(acquireCalls, 0);
  });

  for (const dependencyName of ["acquireLock", "prepareRuntime"] as const) {
    await t.test(`while reading the ${dependencyName} dependency`, (t) => {
      const identity = createRepositoryFixture(t);
      let dependencyCalls = 0;
      const supplied = {
        acquireLock: () => {
          dependencyCalls += 1;
          return { failure: "lock" as const };
        },
        prepareRuntime: () => {
          dependencyCalls += 1;
          return { failure: "docker" as const };
        },
      };
      Object.defineProperty(supplied, dependencyName, {
        get: () => {
          rmSync(path.join(identity.workdir, "package.json"));
          throw new Error("sensitive dependency snapshot failure");
        },
      });

      assert.deepEqual(prepareLocalSupabaseSession(supplied, identity), {
        failure: "identity",
      });
      assert.equal(dependencyCalls, 0);
    });
  }

  await t.test("after acquisition", (t) => {
    const identity = createRepositoryFixture(t);
    const events: string[] = [];
    const result = prepareLocalSupabaseSession(
      dependencies(
        () => {
          rmSync(path.join(identity.workdir, "package.json"));
          return {
            lock: {
              release: () => {
                events.push("release");
                return true;
              },
            },
          };
        },
        () => {
          events.push("prepare");
          return { failure: "docker" };
        },
      ),
      identity,
    );
    assert.deepEqual(result, { failure: "identity" });
    assert.deepEqual(events, ["release"]);
  });

  for (const [name, outcomes] of [
    ["after acquisition with transient false", [false, true]],
    [
      "after acquisition with transient throw",
      [new Error("sensitive release failure"), true],
    ],
  ] as const) {
    await t.test(name, (t) => {
      const identity = createRepositoryFixture(t);
      const events: string[] = [];
      const release = sequencedOperation(events, "release", outcomes);
      let prepares = 0;
      const result = prepareLocalSupabaseSession(
        dependencies(
          () => {
            rmSync(path.join(identity.workdir, "package.json"));
            return { lock: { release: release as () => boolean } };
          },
          () => {
            prepares += 1;
            return { failure: "docker" };
          },
        ),
        identity,
      );
      assert.deepEqual(result, { failure: "identity" });
      assert.deepEqual(events, ["release", "release"]);
      assert.equal(prepares, 0);
    });
  }

  await t.test("while returning an acquisition failure", (t) => {
    const identity = createRepositoryFixture(t);
    const result = prepareLocalSupabaseSession(
      dependencies(
        () => {
          rmSync(path.join(identity.workdir, "package.json"));
          return { failure: "busy" };
        },
        () => ({ failure: "docker" }),
      ),
      identity,
    );
    assert.deepEqual(result, { failure: "identity" });
  });

  await t.test("while throwing from acquisition", (t) => {
    const identity = createRepositoryFixture(t);
    const result = prepareLocalSupabaseSession(
      dependencies(
        () => {
          rmSync(path.join(identity.workdir, "package.json"));
          throw new Error("sensitive acquisition failure");
        },
        () => ({ failure: "docker" }),
      ),
      identity,
    );
    assert.deepEqual(result, { failure: "identity" });
  });

  await t.test("during runtime preparation", (t) => {
    const identity = createRepositoryFixture(t);
    let releases = 0;
    const result = prepareLocalSupabaseSession(
      dependencies(
        () => ({
          lock: {
            release: () => {
              releases += 1;
              return true;
            },
          },
        }),
        () => {
          rmSync(path.join(identity.workdir, "package.json"));
          return { failure: "docker" };
        },
      ),
      identity,
    );
    assert.deepEqual(result, { failure: "identity" });
    assert.equal(releases, 1);
  });

  await t.test("while returning a prepared runtime", (t) => {
    const identity = createRepositoryFixture(t);
    const events: string[] = [];
    const runtime = runtimeFixture(identity, () => {
      events.push("dispose");
      return true;
    });
    const result = prepareLocalSupabaseSession(
      dependencies(
        () => ({
          lock: {
            release: () => {
              events.push("release");
              return true;
            },
          },
        }),
        () => {
          rmSync(path.join(identity.workdir, "package.json"));
          return { runtime };
        },
      ),
      identity,
    );
    assert.deepEqual(result, { failure: "identity" });
    assert.deepEqual(events, ["dispose", "release"]);
  });

  await t.test("while throwing from runtime preparation", (t) => {
    const identity = createRepositoryFixture(t);
    const events: string[] = [];
    const result = prepareLocalSupabaseSession(
      dependencies(
        () => ({
          lock: {
            release: () => {
              events.push("release");
              return true;
            },
          },
        }),
        () => {
          rmSync(path.join(identity.workdir, "package.json"));
          throw new Error("sensitive runtime preparation failure");
        },
      ),
      identity,
    );
    assert.deepEqual(result, { failure: "identity" });
    assert.deepEqual(events, ["release"]);
  });
});

test("retries only unfinished disposal phases and disables operations immediately", async (t) => {
  for (const [name, runtimeOutcomes, lockOutcomes, expectedEvents] of [
    ["runtime retry", [false, true], [true], ["dispose", "release", "dispose"]],
    ["lock retry", [true], [false, true], ["dispose", "release", "release"]],
    [
      "throwing phases",
      [new Error("sensitive runtime"), true],
      [new Error("sensitive lock"), true],
      ["dispose", "release", "dispose", "release"],
    ],
    [
      "non-boolean phases",
      [{}, true],
      [{}, true],
      ["dispose", "release", "dispose", "release"],
    ],
  ] as const) {
    await t.test(name, (t) => {
      const identity = createRepositoryFixture(t);
      const events: string[] = [];
      let runtimeCalls = 0;
      const rawDispose = sequencedOperation(events, "dispose", runtimeOutcomes);
      const runtime = runtimeFixture(identity, () => {
        runtimeCalls += 1;
        return rawDispose();
      });
      const release = sequencedOperation(events, "release", lockOutcomes);
      const preparation = prepareLocalSupabaseSession(
        dependencies(
          () => ({ lock: { release: release as () => boolean } }),
          () => ({ runtime }),
        ),
        identity,
      );
      assertPrepared(preparation);

      assert.equal(preparation.session.dispose(), false);
      const eventsAfterFirst = events.length;
      assert.equal(
        preparation.session.runtime.runSupabase("status").status,
        null,
      );
      assert.deepEqual(preparation.session.runtime.docker.inspectNetwork(), {
        failure: "docker",
      });
      assert.equal(events.length, eventsAfterFirst);
      assert.equal(preparation.session.dispose(), true);
      assert.equal(preparation.session.dispose(), true);
      assert.deepEqual(events, expectedEvents);
      assert.equal(runtimeCalls, runtimeOutcomes.length > 1 ? 2 : 1);
    });
  }
});

test("does not release the session from inside an active runtime operation", (t) => {
  const identity = createRepositoryFixture(t);
  const events: string[] = [];
  let reenter = (): boolean => false;
  const rejectDisposal = (operation: string): void => {
    events.push(operation);
    assert.equal(reenter(), false);
  };
  const baseRuntime = runtimeFixture(identity, () => {
    events.push("dispose");
    return true;
  });
  const runtime: PreparedLocalSupabaseRuntime = {
    ...baseRuntime,
    runSupabase: () => {
      rejectDisposal("run");
      return commandResult();
    },
    docker: {
      createNetwork: () => {
        rejectDisposal("create");
        return true;
      },
      inspectNetwork: () => {
        rejectDisposal("network");
        return { state: "absent" };
      },
      inspectProjectContainers: () => {
        rejectDisposal("containers");
        return { state: "absent" };
      },
      removeNetwork: () => {
        rejectDisposal("remove-network");
        return true;
      },
      removeProjectContainers: () => {
        rejectDisposal("remove");
        return true;
      },
    },
  };
  const preparation = prepareLocalSupabaseSession(
    dependencies(
      () => ({
        lock: {
          release: () => {
            events.push("release");
            return true;
          },
        },
      }),
      () => ({ runtime }),
    ),
    identity,
  );
  assertPrepared(preparation);
  reenter = preparation.session.dispose;

  assert.equal(preparation.session.runtime.runSupabase("status").status, 0);
  assert.equal(preparation.session.runtime.docker.createNetwork(), true);
  assert.deepEqual(preparation.session.runtime.docker.inspectNetwork(), {
    state: "absent",
  });
  assert.deepEqual(
    preparation.session.runtime.docker.inspectProjectContainers(),
    { state: "absent" },
  );
  assert.equal(
    preparation.session.runtime.docker.removeProjectContainers(),
    true,
  );
  assert.deepEqual(events, [
    "run",
    "create",
    "network",
    "containers",
    "remove",
  ]);
  assert.equal(preparation.session.dispose(), true);
  assert.deepEqual(events.slice(-2), ["dispose", "release"]);
});

test("rejects reentrant disposal without duplicating cleanup", (t) => {
  const identity = createRepositoryFixture(t);
  const events: string[] = [];
  let reenter = (): boolean => false;
  const runtime = runtimeFixture(identity, () => {
    events.push("dispose");
    assert.equal(reenter(), false);
    return true;
  });
  const preparation = prepareLocalSupabaseSession(
    dependencies(
      () => ({
        lock: {
          release: () => {
            events.push("release");
            assert.equal(reenter(), false);
            return true;
          },
        },
      }),
      () => ({ runtime }),
    ),
    identity,
  );
  assertPrepared(preparation);
  reenter = preparation.session.dispose;
  assert.equal(preparation.session.dispose(), true);
  assert.equal(preparation.session.dispose(), true);
  assert.deepEqual(events, ["dispose", "release"]);
});

test("keeps the session non-reentrant until composite disposal completes", (t) => {
  const identity = createRepositoryFixture(t);
  let held = false;
  let preparations = 0;
  const supplied = dependencies(
    () => {
      if (held) return { failure: "busy" };
      held = true;
      return {
        lock: {
          release: () => {
            held = false;
            return true;
          },
        },
      };
    },
    () => {
      preparations += 1;
      return { runtime: runtimeFixture(identity) };
    },
  );

  const first = prepareLocalSupabaseSession(supplied, identity);
  assertPrepared(first);
  assert.deepEqual(prepareLocalSupabaseSession(supplied, identity), {
    failure: "busy",
  });
  assert.equal(preparations, 1);
  assert.equal(first.session.dispose(), true);

  const second = prepareLocalSupabaseSession(supplied, identity);
  assertPrepared(second);
  assert.equal(preparations, 2);
  assert.equal(second.session.dispose(), true);
});
