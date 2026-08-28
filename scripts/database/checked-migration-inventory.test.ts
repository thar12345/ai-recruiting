import assert from "node:assert/strict";
import type { SpawnSyncOptions } from "node:child_process";
import test from "node:test";

import {
  CheckedMigrationInventoryError,
  type CheckedMigrationInventoryGitRunner,
  readCheckedMigrationInventory,
} from "./checked-migration-inventory.js";
import { localSupabaseIdentity } from "./supabase-identity.js";

interface GitResult {
  readonly error?: Error;
  readonly signal: NodeJS.Signals | null;
  readonly status: number | null;
  readonly stdout?: unknown;
}

interface GitCall {
  readonly arguments: readonly string[];
  readonly command: string;
  readonly options: SpawnSyncOptions;
}

interface HarnessOptions {
  readonly ignored?: unknown;
  readonly root?: unknown;
  readonly tracked?: unknown;
}

const rootSuccess: GitResult = {
  signal: null,
  status: 0,
  stdout: "true\n\n",
};
const trackedSuccess: GitResult = { signal: null, status: 0 };
const notIgnored: GitResult = { signal: null, status: 1 };
const migrationPath =
  "supabase/migrations/20260827114317_create_database_foundations.sql";

function harness(options: HarnessOptions = {}) {
  const calls: GitCall[] = [];
  let usedRunnerReceiver = false;
  const runner: CheckedMigrationInventoryGitRunner = {
    run(command, arguments_, spawnOptions) {
      usedRunnerReceiver = this === runner;
      calls.push({
        arguments: Object.freeze([...arguments_]),
        command,
        options: spawnOptions,
      });
      if (arguments_[1] === "rev-parse") {
        return Object.hasOwn(options, "root") ? options.root : rootSuccess;
      }
      if (arguments_[1] === "ls-files") {
        return Object.hasOwn(options, "tracked")
          ? options.tracked
          : trackedSuccess;
      }
      if (arguments_[1] === "check-ignore") {
        return Object.hasOwn(options, "ignored") ? options.ignored : notIgnored;
      }
      throw new Error("unexpected Git operation");
    },
  };
  return { calls, runner, usedRunnerReceiver: () => usedRunnerReceiver };
}

async function assertFixedFailure(operation: Promise<unknown>): Promise<void> {
  await assert.rejects(operation, (error: unknown) => {
    assert.equal(error instanceof CheckedMigrationInventoryError, true);
    assert.equal(
      (error as Error).message,
      "The checked local Supabase migration inventory is unavailable.",
    );
    assert.doesNotMatch((error as Error).message, /planted-sensitive-value/u);
    assert.equal("cause" in (error as Error), false);
    return true;
  });
}

test("binds exact Git checks to the current worktree", async () => {
  const context = harness();
  const inventory = await readCheckedMigrationInventory(context.runner);

  assert.equal(inventory.length >= 1, true);
  assert.equal(
    inventory.some(
      ({ filename }) =>
        filename === "20260827114317_create_database_foundations.sql",
    ),
    true,
  );
  assert.equal(Object.isFrozen(inventory), true);
  assert.deepEqual(
    Object.keys(inventory),
    Array.from({ length: inventory.length }, (_value, index) => String(index)),
  );
  assert.deepEqual(Object.getOwnPropertyDescriptor(inventory, "then"), {
    configurable: false,
    enumerable: false,
    value: undefined,
    writable: false,
  });
  assert.equal(context.usedRunnerReceiver(), false);

  assert.equal(context.calls.length, 1 + inventory.length * 2);
  assert.equal(
    context.calls.every(({ command }) => command === "git"),
    true,
  );
  assert.deepEqual(context.calls[0]?.arguments, [
    "--no-optional-locks",
    "rev-parse",
    "--is-inside-work-tree",
    "--show-prefix",
  ]);
  const foundationTracked = context.calls.find(
    ({ arguments: arguments_ }) =>
      arguments_[1] === "ls-files" && arguments_.at(-1) === migrationPath,
  );
  const foundationIgnored = context.calls.find(
    ({ arguments: arguments_ }) =>
      arguments_[1] === "check-ignore" && arguments_.at(-1) === migrationPath,
  );
  assert.deepEqual(foundationTracked?.arguments, [
    "--no-optional-locks",
    "ls-files",
    "--error-unmatch",
    "--",
    migrationPath,
  ]);
  assert.deepEqual(foundationIgnored?.arguments, [
    "--no-optional-locks",
    "check-ignore",
    "--quiet",
    "--no-index",
    "--",
    migrationPath,
  ]);

  for (const { options } of context.calls) {
    assert.equal(options.cwd, localSupabaseIdentity.workdir);
    assert.equal(options.killSignal, "SIGKILL");
    assert.equal(options.shell, false);
    assert.equal(options.timeout, 10_000);
    assert.equal(options.windowsHide, true);
    assert.equal(Object.getPrototypeOf(options.env), null);
    assert.equal(Object.isFrozen(options.env), true);
    assert.equal(options.env?.GIT_OPTIONAL_LOCKS, "0");
    assert.equal(options.env?.GIT_TERMINAL_PROMPT, "0");
    assert.deepEqual(
      Object.keys(options.env ?? {}).filter(
        (name) =>
          name.toUpperCase().startsWith("GIT_") &&
          name !== "GIT_OPTIONAL_LOCKS" &&
          name !== "GIT_TERMINAL_PROMPT",
      ),
      [],
    );
  }
  assert.deepEqual(context.calls[0]?.options.stdio, [
    "ignore",
    "pipe",
    "ignore",
  ]);
  assert.equal(context.calls[0]?.options.encoding, "utf8");
  assert.equal(context.calls[0]?.options.maxBuffer, 64);
  for (const { options } of context.calls.slice(1)) {
    assert.equal(options.stdio, "ignore");
    assert.equal(options.encoding, undefined);
  }
});

test("the system adapter reads the checked foundation migration", async () => {
  const inventory = await readCheckedMigrationInventory();
  const foundation = inventory.find(
    ({ version }) => version === "20260827114317",
  );
  assert.equal(foundation?.name, "create_database_foundations");
  assert.equal((foundation?.statements.length ?? 0) > 0, true);
});

test("uses captured intrinsics while sanitizing the Git environment", async () => {
  const create = Object.getOwnPropertyDescriptor(Object, "create");
  const startsWith = Object.getOwnPropertyDescriptor(
    String.prototype,
    "startsWith",
  );
  assert.notEqual(create, undefined);
  const toUpperCase = Object.getOwnPropertyDescriptor(
    String.prototype,
    "toUpperCase",
  );
  assert.notEqual(startsWith, undefined);
  assert.notEqual(toUpperCase, undefined);
  let environment: NodeJS.ProcessEnv | undefined;
  let restored = false;
  const restore = (): void => {
    if (restored) return;
    Object.defineProperty(Object, "create", create!);
    Object.defineProperty(String.prototype, "startsWith", startsWith!);
    Object.defineProperty(String.prototype, "toUpperCase", toUpperCase!);
    restored = true;
  };
  const runner: CheckedMigrationInventoryGitRunner = {
    run: (_command, arguments_, options) => {
      environment = options.env;
      if (arguments_[1] === "rev-parse") {
        restore();
        return rootSuccess;
      }
      return arguments_[1] === "ls-files" ? trackedSuccess : notIgnored;
    },
  };

  Object.defineProperty(String.prototype, "startsWith", {
    ...startsWith,
    value: () => false,
  });
  Object.defineProperty(String.prototype, "toUpperCase", {
    ...toUpperCase,
    value: () => "NOT_GIT",
  });
  Object.defineProperty(Object, "create", {
    ...create,
    value: () => ({ GIT_DIR: "/planted/other-index" }),
  });
  try {
    const inventory = await readCheckedMigrationInventory(runner);
    assert.equal(inventory.length >= 1, true);
  } finally {
    restore();
  }

  assert.equal(environment?.GIT_OPTIONAL_LOCKS, "0");
  assert.equal(environment?.GIT_TERMINAL_PROMPT, "0");
  assert.equal(environment?.GIT_DIR, undefined);
  assert.deepEqual(
    Object.keys(environment ?? {}).filter(
      (name) =>
        name.toUpperCase().startsWith("GIT_") &&
        name !== "GIT_OPTIONAL_LOCKS" &&
        name !== "GIT_TERMINAL_PROMPT",
    ),
    [],
  );
});

test("requires an exact bounded repository-root proof", async () => {
  for (const suppliedRoot of [
    { signal: null, status: 0, stdout: "true\n" },
    { signal: null, status: 0, stdout: "true\nsubdirectory/\n" },
    { signal: null, status: 0, stdout: Buffer.from("true\n\n") },
    { signal: null, status: 1, stdout: "true\n\n" },
    { signal: null, status: 2, stdout: "planted-sensitive-value" },
    { signal: "SIGTERM", status: null, stdout: "true\n\n" },
    {
      error: new Error("planted-sensitive-value"),
      signal: null,
      status: null,
      stdout: "true\n\n",
    },
    null,
    () => {
      const rejected = Promise.reject(new Error("planted-sensitive-value"));
      void rejected.catch(() => undefined);
      return rejected;
    },
  ]) {
    const root =
      typeof suppliedRoot === "function" ? suppliedRoot() : suppliedRoot;
    const context = harness({ root });
    await assertFixedFailure(readCheckedMigrationInventory(context.runner));
    assert.equal(context.calls.length, 1);
  }
});

test("fails closed when a migration is untracked before checking ignores", async () => {
  const context = harness({
    tracked: { signal: null, status: 1 },
  });
  await assertFixedFailure(readCheckedMigrationInventory(context.runner));
  assert.deepEqual(
    context.calls.map(({ arguments: arguments_ }) => arguments_[1]),
    ["rev-parse", "ls-files"],
  );
});

test("fails closed when a tracked migration is ignored", async () => {
  const context = harness({
    ignored: { signal: null, status: 0 },
  });
  await assertFixedFailure(readCheckedMigrationInventory(context.runner));
  assert.deepEqual(
    context.calls.map(({ arguments: arguments_ }) => arguments_[1]),
    ["rev-parse", "ls-files", "check-ignore"],
  );
});

test("rejects every fatal tracked and ignore result", async () => {
  const failures: readonly unknown[] = [
    { signal: null, status: 2 },
    { signal: null, status: null },
    { signal: "SIGKILL", status: null },
    {
      error: new Error("planted-sensitive-value"),
      signal: null,
      status: null,
    },
    { signal: null, status: 0, stdout: 1 },
    () => {
      const rejected = Promise.reject(new Error("planted-sensitive-value"));
      void rejected.catch(() => undefined);
      return rejected;
    },
    "planted-sensitive-value",
  ];

  for (const suppliedTracked of failures) {
    const tracked =
      typeof suppliedTracked === "function"
        ? suppliedTracked()
        : suppliedTracked;
    await assertFixedFailure(
      readCheckedMigrationInventory(harness({ tracked }).runner),
    );
  }
  for (const suppliedIgnored of failures) {
    const ignored =
      typeof suppliedIgnored === "function"
        ? suppliedIgnored()
        : suppliedIgnored;
    await assertFixedFailure(
      readCheckedMigrationInventory(harness({ ignored }).runner),
    );
  }
});

test("redacts thrown Git failures", async () => {
  let calls = 0;
  await assertFixedFailure(
    readCheckedMigrationInventory({
      run: () => {
        calls += 1;
        throw new Error("planted-sensitive-value");
      },
    }),
  );
  assert.equal(calls, 1);
});

test("captures one own runner method without invoking accessors", async () => {
  let reads = 0;
  const accessor = Object.create(null) as CheckedMigrationInventoryGitRunner;
  Object.defineProperty(accessor, "run", {
    get: () => {
      reads += 1;
      return () => rootSuccess;
    },
  });
  await assertFixedFailure(readCheckedMigrationInventory(accessor));
  assert.equal(reads, 0);

  let traps = 0;
  const proxy = new Proxy(
    { run: () => rootSuccess },
    {
      getOwnPropertyDescriptor: () => {
        traps += 1;
        return undefined;
      },
    },
  );
  await assertFixedFailure(readCheckedMigrationInventory(proxy));
  assert.equal(traps, 0);
});

test("captures Git result fields without invoking accessors", async () => {
  let reads = 0;
  const root = { signal: null, status: 0 } as Record<string, unknown>;
  Object.defineProperty(root, "stdout", {
    get: () => {
      reads += 1;
      return "true\n\n";
    },
  });
  await assertFixedFailure(
    readCheckedMigrationInventory(harness({ root }).runner),
  );
  assert.equal(reads, 0);
});
