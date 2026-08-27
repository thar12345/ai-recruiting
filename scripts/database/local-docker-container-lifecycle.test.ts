import assert from "node:assert/strict";
import type { SpawnSyncOptionsWithStringEncoding } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";

import {
  createLocalDockerContainerLifecycle,
  type LocalDockerContainerLifecycleDependencies,
} from "./local-docker-container-lifecycle.js";
import type { LocalDockerContainerStatus } from "./local-docker-containers.js";
import type { LocalDockerSpawnResult } from "./local-docker.js";
import {
  localSupabaseIdentity,
  resolveLocalSupabaseIdentity,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";

const firstContainerId = "a".repeat(64);
const secondContainerId = "b".repeat(64);
const networkId = "c".repeat(64);

interface ContainerFixture {
  readonly composeProject?: string | null;
  readonly id: string;
  readonly name?: string;
  readonly project?: string | null;
  readonly status?: LocalDockerContainerStatus;
  readonly workdir?: string | null;
}

interface CommandCall {
  readonly arguments_: readonly string[];
  readonly mode: "captured" | "quiet";
  readonly options: SpawnSyncOptionsWithStringEncoding;
}

interface HarnessState {
  containers: ContainerFixture[];
}

interface HarnessOptions {
  readonly containers?: readonly ContainerFixture[];
  readonly identity?: LocalSupabaseIdentity;
  readonly response?: (
    call: CommandCall,
    state: HarnessState,
  ) => LocalDockerSpawnResult | undefined;
}

function result(stdout = "", status = 0): LocalDockerSpawnResult {
  return { signal: null, status, stdout };
}

function selected<T extends object, K extends keyof T>(
  value: T,
  key: K,
  fallback: Exclude<T[K], undefined>,
): Exclude<T[K], undefined> {
  return (Object.hasOwn(value, key) ? value[key] : fallback) as Exclude<
    T[K],
    undefined
  >;
}

function inspectionOutput(
  fixture: ContainerFixture,
  identity: LocalSupabaseIdentity,
): string {
  return [
    fixture.id,
    fixture.name ?? `/supabase_db_${identity.projectId}`,
    fixture.status ?? "running",
    selected(fixture, "project", identity.projectId),
    selected(fixture, "composeProject", identity.projectId),
    selected(fixture, "workdir", identity.workdir),
    { [identity.networkId]: { NetworkID: networkId } },
    {},
  ]
    .map((value) => JSON.stringify(value))
    .join("\t");
}

function createHarness(options: HarnessOptions = {}) {
  const calls: CommandCall[] = [];
  const identity = options.identity ?? localSupabaseIdentity;
  const state: HarnessState = {
    containers: [...(options.containers ?? [{ id: firstContainerId }])],
  };

  const execute = (
    mode: CommandCall["mode"],
    arguments_: readonly string[],
    commandOptions: SpawnSyncOptionsWithStringEncoding,
  ): LocalDockerSpawnResult => {
    const call = { arguments_: [...arguments_], mode, options: commandOptions };
    calls.push(call);
    const override = options.response?.(call, state);
    if (override !== undefined) return override;

    if (mode === "captured" && arguments_[0] === "ps") {
      return state.containers.length === 0
        ? result()
        : result(`${state.containers.map(({ id }) => id).join("\n")}\n`);
    }
    if (
      mode === "captured" &&
      arguments_[0] === "container" &&
      arguments_[1] === "inspect"
    ) {
      const byId = new Map(
        state.containers.map((container) => [container.id, container]),
      );
      const requestedIds = arguments_.slice(4);
      if (requestedIds.some((id) => !byId.has(id))) return result("", 1);
      return result(
        `${requestedIds
          .map((id) => inspectionOutput(byId.get(id)!, identity))
          .join("\n")}\n`,
      );
    }
    if (
      mode === "quiet" &&
      arguments_[0] === "container" &&
      arguments_[1] === "stop"
    ) {
      return result();
    }
    if (
      mode === "quiet" &&
      arguments_[0] === "container" &&
      arguments_[1] === "rm"
    ) {
      const removedIds = new Set(arguments_.slice(3));
      state.containers = state.containers.filter(
        ({ id }) => !removedIds.has(id),
      );
      return result();
    }
    throw new Error("unexpected Docker command");
  };

  const dependencies: LocalDockerContainerLifecycleDependencies = {
    captured: (arguments_, commandOptions) =>
      execute("captured", arguments_, commandOptions),
    quiet: (arguments_, commandOptions) =>
      execute("quiet", arguments_, commandOptions),
  };
  return { calls, dependencies, state };
}

function createRepositoryFixture(t: TestContext): LocalSupabaseIdentity {
  const root = mkdtempSync(path.join(tmpdir(), "provena-lifecycle-tests-"));
  mkdirSync(path.join(root, "supabase"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), '{"name":"provena-os"}\n');
  writeFileSync(
    path.join(root, "supabase", "config.toml"),
    'project_id = "provena-os"\n',
  );
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return resolveLocalSupabaseIdentity(root);
}

test("gracefully stops and removes only exact IDs from every container state", () => {
  const statuses = [
    "created",
    "dead",
    "exited",
    "paused",
    "removing",
    "restarting",
    "running",
  ] satisfies readonly LocalDockerContainerStatus[];
  const containers = statuses.map((status, index) => ({
    id: (index + 1).toString(16).repeat(64),
    name: `/owned_${status}`,
    status,
  }));
  const harness = createHarness({ containers });
  const lifecycle = createLocalDockerContainerLifecycle(
    localSupabaseIdentity,
    harness.dependencies,
  );

  assert.equal(
    Reflect.apply(lifecycle.removeProjectContainers, { hostile: true }, [
      "ignored",
    ]),
    true,
  );
  assert.equal(Object.isFrozen(lifecycle), true);
  assert.deepEqual(harness.state.containers, []);

  const mutationCalls = harness.calls.filter(({ mode }) => mode === "quiet");
  const ids = containers.map(({ id }) => id).sort();
  assert.deepEqual(
    mutationCalls.map(({ arguments_ }) => arguments_),
    [
      ["container", "stop", "--timeout", "10", ...ids],
      ["container", "rm", "--force", ...ids],
    ],
  );
  assert.equal(
    mutationCalls.some(({ arguments_ }) =>
      arguments_.some((argument) =>
        ["--volumes", "network", "prune"].includes(argument),
      ),
    ),
    false,
  );
  for (const call of mutationCalls) {
    assert.equal(call.options.encoding, "utf8");
    assert.equal(call.options.killSignal, "SIGKILL");
    assert.equal(call.options.maxBuffer, undefined);
    assert.equal(call.options.shell, false);
    assert.deepEqual(call.options.stdio, ["ignore", "ignore", "ignore"]);
    assert.equal(call.options.timeout, 30_000);
  }
});

test("treats initial absence as idempotent success without mutation", () => {
  const harness = createHarness({ containers: [] });
  const lifecycle = createLocalDockerContainerLifecycle(
    localSupabaseIdentity,
    harness.dependencies,
  );

  assert.equal(lifecycle.removeProjectContainers(), true);
  assert.equal(harness.calls.length, 1);
  assert.equal(harness.calls[0]?.mode, "captured");
});

test("blocks the entire mutation when any ownership proof is unsafe", async (t) => {
  for (const [name, unsafe] of [
    ["project", { id: secondContainerId, project: "foreign" }],
    ["compose project", { id: secondContainerId, composeProject: null }],
    ["workdir", { id: secondContainerId, workdir: "/foreign/worktree" }],
  ] as const) {
    await t.test(name, () => {
      const harness = createHarness({
        containers: [{ id: firstContainerId }, unsafe],
      });
      const lifecycle = createLocalDockerContainerLifecycle(
        localSupabaseIdentity,
        harness.dependencies,
      );

      assert.equal(lifecycle.removeProjectContainers(), false);
      assert.equal(
        harness.calls.some(({ mode }) => mode === "quiet"),
        false,
      );
      assert.equal(harness.state.containers.length, 2);
    });
  }
});

test("removes a pinned one-shot job whose workdir label is omitted", () => {
  const harness = createHarness({
    containers: [
      {
        id: firstContainerId,
        name: "/random_migration_job",
        status: "exited",
        workdir: "",
      },
    ],
  });

  assert.equal(
    createLocalDockerContainerLifecycle(
      localSupabaseIdentity,
      harness.dependencies,
    ).removeProjectContainers(),
    true,
  );
  assert.deepEqual(harness.state.containers, []);
});

test("never mutates when the authoritative inventory fails", () => {
  const harness = createHarness({
    response: (call) =>
      call.mode === "captured" && call.arguments_[0] === "ps"
        ? result("sensitive Docker output", 1)
        : undefined,
  });

  assert.equal(
    createLocalDockerContainerLifecycle(
      localSupabaseIdentity,
      harness.dependencies,
    ).removeProjectContainers(),
    false,
  );
  assert.equal(harness.calls.length, 1);
});

test("uses verified absence rather than mutation exit status as authority", () => {
  const harness = createHarness({
    response: (call, state) => {
      if (call.mode !== "quiet") return undefined;
      if (call.arguments_[1] === "stop") return result("sensitive stop", 1);
      state.containers = [];
      return result("sensitive remove", 1);
    },
  });

  assert.equal(
    createLocalDockerContainerLifecycle(
      localSupabaseIdentity,
      harness.dependencies,
    ).removeProjectContainers(),
    true,
  );
  assert.equal(harness.calls.filter(({ mode }) => mode === "quiet").length, 2);
});

test("fails when a survivor, new container, or malformed result remains", async (t) => {
  for (const [name, response] of [
    [
      "survivor",
      (call: CommandCall) =>
        call.mode === "quiet" && call.arguments_[1] === "rm"
          ? result()
          : undefined,
    ],
    [
      "new owned container",
      (call: CommandCall, state: HarnessState) => {
        if (call.mode !== "quiet" || call.arguments_[1] !== "rm") {
          return undefined;
        }
        state.containers = [{ id: secondContainerId, name: "/new_owned" }];
        return result();
      },
    ],
    [
      "new unsafe container",
      (call: CommandCall, state: HarnessState) => {
        if (call.mode !== "quiet" || call.arguments_[1] !== "rm") {
          return undefined;
        }
        state.containers = [
          { id: secondContainerId, name: "/new_unsafe", project: "foreign" },
        ];
        return result();
      },
    ],
    [
      "malformed verification",
      (() => {
        let projectListings = 0;
        return (call: CommandCall, state: HarnessState) => {
          if (call.mode === "captured" && call.arguments_[0] === "ps") {
            projectListings += 1;
            if (projectListings === 3) return result("malformed\n");
          }
          if (call.mode === "quiet" && call.arguments_[1] === "rm") {
            state.containers = [];
            return result();
          }
          return undefined;
        };
      })(),
    ],
  ] as const) {
    await t.test(name, () => {
      const harness = createHarness({ response });
      const lifecycle = createLocalDockerContainerLifecycle(
        localSupabaseIdentity,
        harness.dependencies,
      );

      assert.equal(lifecycle.removeProjectContainers(), false);
      assert.equal(
        harness.calls.filter(({ mode }) => mode === "quiet").length,
        2,
      );
    });
  }
});

test("continues to force removal when graceful stop throws", () => {
  const harness = createHarness({
    response: (call) => {
      if (call.mode === "quiet" && call.arguments_[1] === "stop") {
        throw new Error("sensitive stop failure");
      }
      return undefined;
    },
  });

  assert.equal(
    createLocalDockerContainerLifecycle(
      localSupabaseIdentity,
      harness.dependencies,
    ).removeProjectContainers(),
    true,
  );
  assert.deepEqual(
    harness.calls
      .filter(({ mode }) => mode === "quiet")
      .map(({ arguments_ }) => arguments_[1]),
    ["stop", "rm"],
  );
});

test("snapshots the quiet command and its result behind an inert receiver", () => {
  const harness = createHarness();
  const captured = harness.dependencies.captured;
  const reads = { error: 0, signal: 0, status: 0, stdout: 0 };
  let getterReads = 0;
  let receiverIsInert = true;
  let replacementCalls = 0;
  const original = function (
    this: unknown,
    arguments_: readonly string[],
  ): LocalDockerSpawnResult {
    receiverIsInert =
      receiverIsInert &&
      typeof this === "object" &&
      this !== null &&
      Object.isFrozen(this) &&
      Object.getPrototypeOf(this) === null;
    if (arguments_[1] === "rm") harness.state.containers = [];
    return {
      get error() {
        reads.error += 1;
        return undefined;
      },
      get signal() {
        reads.signal += 1;
        return null;
      },
      get status() {
        reads.status += 1;
        return 0;
      },
      get stdout() {
        reads.stdout += 1;
        return "sensitive";
      },
    } as unknown as LocalDockerSpawnResult;
  };
  let selectedQuiet = original;
  const dependencies = {
    captured,
  } as LocalDockerContainerLifecycleDependencies;
  Object.defineProperty(dependencies, "quiet", {
    get: () => {
      getterReads += 1;
      return selectedQuiet;
    },
  });
  const lifecycle = createLocalDockerContainerLifecycle(
    localSupabaseIdentity,
    dependencies,
  );
  selectedQuiet = () => {
    replacementCalls += 1;
    return result();
  };

  assert.equal(lifecycle.removeProjectContainers(), true);
  assert.equal(getterReads, 1);
  assert.equal(replacementCalls, 0);
  assert.equal(receiverIsInert, true);
  assert.deepEqual(reads, { error: 2, signal: 2, status: 2, stdout: 0 });
});

test("rejects invalid identities and dependency snapshot races", (t) => {
  assert.throws(
    () =>
      createLocalDockerContainerLifecycle(
        { ...localSupabaseIdentity, projectId: "foreign" },
        createHarness().dependencies,
      ),
    { message: "The local Docker container lifecycle is unavailable." },
  );

  const identity = createRepositoryFixture(t);
  const harness = createHarness({ identity });
  const dependencies = {} as LocalDockerContainerLifecycleDependencies;
  Object.defineProperty(dependencies, "captured", {
    get: () => {
      rmSync(path.join(identity.workdir, "package.json"));
      return harness.dependencies.captured;
    },
  });
  Object.defineProperty(dependencies, "quiet", {
    get: () => harness.dependencies.quiet,
  });
  assert.throws(
    () => createLocalDockerContainerLifecycle(identity, dependencies),
    {
      message: "The local Docker container lifecycle is unavailable.",
    },
  );
});

test("revalidates the worktree before and between destructive commands", async (t) => {
  await t.test("before cleanup", (t) => {
    const identity = createRepositoryFixture(t);
    const harness = createHarness({ identity });
    const lifecycle = createLocalDockerContainerLifecycle(
      identity,
      harness.dependencies,
    );
    rmSync(path.join(identity.workdir, "package.json"));

    assert.equal(lifecycle.removeProjectContainers(), false);
    assert.deepEqual(harness.calls, []);
  });

  await t.test("after graceful stop", (t) => {
    const identity = createRepositoryFixture(t);
    const harness = createHarness({
      identity,
      response: (call) => {
        if (call.mode === "quiet" && call.arguments_[1] === "stop") {
          rmSync(path.join(identity.workdir, "package.json"));
          return result();
        }
        return undefined;
      },
    });
    const lifecycle = createLocalDockerContainerLifecycle(
      identity,
      harness.dependencies,
    );

    assert.equal(lifecycle.removeProjectContainers(), false);
    assert.deepEqual(
      harness.calls
        .filter(({ mode }) => mode === "quiet")
        .map(({ arguments_ }) => arguments_[1]),
      ["stop"],
    );
  });
});
