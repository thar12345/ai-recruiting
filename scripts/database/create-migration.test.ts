import assert from "node:assert/strict";
import test from "node:test";

import { runCreateMigration } from "./create-migration.js";
import { repositoryRoot, supabaseCliEntrypoint } from "./supabase-cli.js";

type SpawnCall = {
  readonly arguments_: readonly string[];
  readonly command: string;
  readonly options: object;
};

type FakeSpawnResult = {
  readonly error?: Error;
  readonly signal: NodeJS.Signals | null;
  readonly status: number | null;
};

function harness(result: FakeSpawnResult = { signal: null, status: 0 }) {
  const calls: SpawnCall[] = [];
  const errors: string[] = [];

  return {
    calls,
    dependencies: {
      nodeExecutable: "/runtime/node",
      spawn: (
        command: string,
        arguments_: readonly string[],
        options: object,
      ) => {
        calls.push({ arguments_, command, options });
        return result;
      },
      stderr: (message: string) => errors.push(message),
    },
    errors,
  };
}

test("creates a migration through the repository-pinned CLI", () => {
  const context = harness();

  assert.equal(
    runCreateMigration(["create_platform_schemas"], context.dependencies),
    0,
  );
  assert.deepEqual(context.errors, []);
  assert.deepEqual(context.calls, [
    {
      arguments_: [
        supabaseCliEntrypoint,
        "migration",
        "new",
        "create_platform_schemas",
      ],
      command: "/runtime/node",
      options: {
        cwd: repositoryRoot,
        shell: false,
        stdio: "inherit",
      },
    },
  ]);
});

test("accepts pnpm's explicit argument separator", () => {
  const context = harness();

  assert.equal(
    runCreateMigration(["--", "create_platform_schemas"], context.dependencies),
    0,
  );
  assert.deepEqual(context.calls[0]?.arguments_, [
    supabaseCliEntrypoint,
    "migration",
    "new",
    "create_platform_schemas",
  ]);
});

test("accepts digits after the initial lowercase letter", () => {
  const context = harness();

  assert.equal(runCreateMigration(["add_v2_index"], context.dependencies), 0);
  assert.equal(context.calls.length, 1);
});

test("rejects unsafe names and invalid argument counts before spawning", () => {
  const invalidArguments = [
    [],
    ["one", "two"],
    ["--"],
    ["--", "one", "two"],
    ["--", "--", "create_users"],
    ["Create_users"],
    ["create-users"],
    ["_create_users"],
    ["create_users_"],
    ["create__users"],
    ["create users"],
    ["create/users"],
    ["create.users"],
    ["create;touch_pwned"],
    ["create_users\n"],
    [`a${"b".repeat(100)}`],
  ] as const;

  for (const arguments_ of invalidArguments) {
    const context = harness();

    assert.equal(runCreateMigration(arguments_, context.dependencies), 2);
    assert.equal(context.calls.length, 0);
    assert.equal(context.errors.length, 1);
  }
});

test("preserves a nonzero CLI exit status", () => {
  const context = harness({ signal: null, status: 7 });

  assert.equal(runCreateMigration(["add_index"], context.dependencies), 7);
  assert.deepEqual(context.errors, []);
});

test("reports a CLI spawn error without exposing its contents", () => {
  const context = harness({
    error: new Error("sensitive operating-system detail"),
    signal: null,
    status: null,
  });

  assert.equal(runCreateMigration(["add_index"], context.dependencies), 1);
  assert.deepEqual(context.errors, [
    "The repository-pinned Supabase CLI could not start.",
  ]);
  assert.doesNotMatch(context.errors.join("\n"), /sensitive/u);
});

test("reports an interrupted CLI process", () => {
  const context = harness({ signal: "SIGTERM", status: null });

  assert.equal(runCreateMigration(["add_index"], context.dependencies), 1);
  assert.deepEqual(context.errors, [
    "The Supabase CLI was interrupted before creating the migration.",
  ]);
});
