import assert from "node:assert/strict";
import {
  chmod,
  lstat,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import {
  createLocalMemberConfiguration,
  localMemberDatabaseClientConfig,
  normalizeLocalMemberEmails,
  parseLocalMemberConfiguration,
  readLocalMemberConfiguration,
  requireEmptyLocalMembers,
  runLocalMembersCli,
  synchronizeLocalMembers,
  writeLocalMemberConfiguration,
  type LocalMemberConfiguration,
  type LocalMemberSyncDependencies,
} from "./local-members.js";

const configuredEmails = [
  "alpha@example.invalid",
  "beta@example.invalid",
  "gamma@example.invalid",
] as const;
const configuration = createLocalMemberConfiguration(configuredEmails);
const alphaId = "11111111-1111-4111-8111-111111111111";
const betaId = "22222222-2222-4222-8222-222222222222";
const gammaId = "33333333-3333-4333-8333-333333333333";
const unrelatedId = "44444444-4444-4444-8444-444444444444";

type QueryCall = Readonly<{
  parameters: readonly unknown[] | undefined;
  statement: string;
}>;

type SyncHarnessOptions = Readonly<{
  query: (
    statement: string,
    parameters: readonly unknown[] | undefined,
  ) => Promise<readonly Record<string, unknown>[]>;
  topology?: unknown;
}>;

function syncHarness(options: SyncHarnessOptions) {
  const events: string[] = [];
  const queries: QueryCall[] = [];
  const clientConfigurations: unknown[] = [];
  let disposed = 0;
  let ended = 0;
  const dependencies: LocalMemberSyncDependencies = {
    createClient: (clientConfiguration) => {
      events.push("create-client");
      clientConfigurations.push(clientConfiguration);
      return {
        connect: async () => {
          events.push("connect");
        },
        end: async () => {
          events.push("end");
          ended += 1;
        },
        query: async (statement, parameters) => {
          events.push("query");
          queries.push({ parameters, statement });
          return { rows: await options.query(statement, parameters) };
        },
      };
    },
    prepareSession: () => {
      events.push("prepare-session");
      return {
        dispose: () => {
          events.push("dispose");
          disposed += 1;
          return true;
        },
        verifyTopology: async () => {
          events.push("verify-topology");
          return options.topology ?? Object.freeze({ state: "ready" });
        },
      };
    },
  };
  return {
    clientConfigurations,
    dependencies,
    events,
    queries,
    state: () => ({ disposed, ended }),
  };
}

function rowsForConfiguredActiveMembers(): readonly Record<string, unknown>[] {
  return configuredEmails.map((email, index) => ({
    email,
    member_id: [alphaId, betaId, gammaId][index],
    status: "active",
  }));
}

function successfulNoOpQuery(
  statement: string,
): Promise<readonly Record<string, unknown>[]> {
  if (statement.includes("for update")) {
    return Promise.resolve(rowsForConfiguredActiveMembers());
  }
  if (statement.includes("member_row.status = 'active'")) {
    return Promise.resolve(configuredEmails.map((email) => ({ email })));
  }
  return Promise.resolve([]);
}

test("normalizes, deduplicates, and canonically sorts exactly three emails", () => {
  assert.deepEqual(
    normalizeLocalMemberEmails([
      "  GAMMA@EXAMPLE.INVALID ",
      "alpha@example.invalid",
      "Beta@Example.Invalid",
    ]),
    configuredEmails,
  );

  for (const invalid of [
    [],
    configuredEmails.slice(0, 2),
    [...configuredEmails, "delta@example.invalid"],
    [
      "alpha@example.invalid",
      " ALPHA@EXAMPLE.INVALID ",
      "gamma@example.invalid",
    ],
    ["invalid", "beta@example.invalid", "gamma@example.invalid"],
  ]) {
    assert.throws(() => normalizeLocalMemberEmails(invalid));
  }
});

test("parses only the exact canonical versioned JSON shape", () => {
  const valid = `{
    "version": 1,
    "emails": [
      "alpha@example.invalid",
      "beta@example.invalid",
      "gamma@example.invalid"
    ]
  }`;
  assert.deepEqual(parseLocalMemberConfiguration(valid), configuration);

  for (const invalid of [
    "not-json",
    JSON.stringify({ emails: configuredEmails }),
    JSON.stringify({ emails: configuredEmails, version: 2 }),
    JSON.stringify({ emails: configuredEmails, extra: true, version: 1 }),
    JSON.stringify({ emails: [...configuredEmails].reverse(), version: 1 }),
    JSON.stringify({
      emails: [
        "ALPHA@EXAMPLE.INVALID",
        "beta@example.invalid",
        "gamma@example.invalid",
      ],
      version: 1,
    }),
    JSON.stringify({
      emails: [
        "alpha@example.invalid",
        "alpha@example.invalid",
        "gamma@example.invalid",
      ],
      version: 1,
    }),
    JSON.stringify({ emails: configuredEmails, version: 1 }).padEnd(4_097, " "),
  ]) {
    assert.throws(() => parseLocalMemberConfiguration(invalid));
  }
});

test("writes and reads only a canonical mode-0600 configuration", async () => {
  const directory = await mkdtemp(join(tmpdir(), "provena-local-members-"));
  const configurationPath = join(directory, ".provena-local-members.json");
  try {
    await writeLocalMemberConfiguration(configuration, configurationPath);
    const stats = await lstat(configurationPath);
    assert.equal(stats.isFile(), true);
    assert.equal(stats.mode & 0o777, 0o600);
    assert.deepEqual(await readLocalMemberConfiguration(configurationPath), {
      configuration,
      status: "configured",
    });
    assert.deepEqual(JSON.parse(await readFile(configurationPath, "utf8")), {
      emails: configuredEmails,
      version: 1,
    });
    assert.deepEqual(await readdir(directory), [".provena-local-members.json"]);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});

test("rejects unsafe modes, symlinks, and non-regular configuration paths", async () => {
  const directory = await mkdtemp(join(tmpdir(), "provena-local-members-"));
  const unsafeModePath = join(directory, "unsafe-mode.json");
  const targetPath = join(directory, "target.json");
  const symlinkPath = join(directory, "symlink.json");
  const contents = `${JSON.stringify(configuration)}\n`;
  try {
    await writeFile(unsafeModePath, contents, { mode: 0o600 });
    await chmod(unsafeModePath, 0o644);
    await assert.rejects(readLocalMemberConfiguration(unsafeModePath));
    await assert.rejects(
      writeLocalMemberConfiguration(configuration, unsafeModePath),
    );

    await chmod(unsafeModePath, 0o4600);
    await assert.rejects(readLocalMemberConfiguration(unsafeModePath));
    await assert.rejects(
      writeLocalMemberConfiguration(configuration, unsafeModePath),
    );

    await writeFile(targetPath, contents, { mode: 0o600 });
    await symlink(targetPath, symlinkPath);
    await assert.rejects(readLocalMemberConfiguration(symlinkPath));
    await assert.rejects(
      writeLocalMemberConfiguration(configuration, symlinkPath),
    );

    await assert.rejects(readLocalMemberConfiguration(directory));
    await assert.rejects(
      writeLocalMemberConfiguration(configuration, directory),
    );
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});

test("reports a missing configuration without reading another source", async () => {
  const directory = await mkdtemp(join(tmpdir(), "provena-local-members-"));
  try {
    assert.deepEqual(
      await readLocalMemberConfiguration(join(directory, "missing.json")),
      { status: "missing" },
    );
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});

test("configure prompts sequentially, validates before writing, and synchronizes immediately", async () => {
  const promptCalls: number[] = [];
  const output: string[] = [];
  let promptsInFlight = 0;
  let maximumPromptsInFlight = 0;
  let written: LocalMemberConfiguration | undefined;
  let synchronized: LocalMemberConfiguration | undefined;
  const supplied = [
    " Gamma@Example.Invalid ",
    "alpha@example.invalid",
    "BETA@EXAMPLE.INVALID",
  ];

  const exitCode = await runLocalMembersCli(["configure"], {
    prompt: async (position) => {
      promptCalls.push(position);
      promptsInFlight += 1;
      maximumPromptsInFlight = Math.max(
        maximumPromptsInFlight,
        promptsInFlight,
      );
      await Promise.resolve();
      promptsInFlight -= 1;
      return supplied[position - 1] ?? "";
    },
    readConfiguration: async () => ({ status: "missing" }),
    requireEmpty: async () => undefined,
    stderr: (message) => output.push(message),
    stdout: (message) => output.push(message),
    synchronize: async (configured) => {
      synchronized = configured;
    },
    writeConfiguration: async (configured) => {
      written = configured;
    },
  });

  assert.equal(exitCode, 0);
  assert.deepEqual(promptCalls, [1, 2, 3]);
  assert.equal(maximumPromptsInFlight, 1);
  assert.deepEqual(written, configuration);
  assert.deepEqual(synchronized, configuration);
  assert.deepEqual(output, [
    "Local Member configuration was saved and synchronized.",
  ]);
  assert.equal(output.join(" ").includes("@"), false);
});

test("configure collects all three inputs but writes nothing when validation fails", async () => {
  const promptCalls: number[] = [];
  const output: string[] = [];
  let writes = 0;
  let synchronizations = 0;
  const answers = [
    "alpha@example.invalid",
    " ALPHA@EXAMPLE.INVALID ",
    "gamma@example.invalid",
  ];

  assert.equal(
    await runLocalMembersCli(["configure"], {
      prompt: async (position) => {
        promptCalls.push(position);
        return answers[position - 1] ?? "";
      },
      readConfiguration: async () => ({ status: "missing" }),
      requireEmpty: async () => undefined,
      stderr: (message) => output.push(message),
      stdout: (message) => output.push(message),
      synchronize: async () => {
        synchronizations += 1;
      },
      writeConfiguration: async () => {
        writes += 1;
      },
    }),
    1,
  );
  assert.deepEqual(promptCalls, [1, 2, 3]);
  assert.equal(writes, 0);
  assert.equal(synchronizations, 0);
  assert.deepEqual(output, ["Local Member configuration failed."]);
});

test("configure reports when the saved configuration still needs synchronization", async () => {
  const output: string[] = [];
  let written: LocalMemberConfiguration | undefined;

  assert.equal(
    await runLocalMembersCli(["configure"], {
      prompt: async (position) => configuredEmails[position - 1] ?? "",
      readConfiguration: async () => ({ status: "missing" }),
      requireEmpty: async () => undefined,
      stderr: (message) => output.push(message),
      stdout: (message) => output.push(message),
      synchronize: async () => {
        throw new Error("alpha@example.invalid private database detail");
      },
      writeConfiguration: async (configured) => {
        written = configured;
      },
    }),
    1,
  );
  assert.deepEqual(written, configuration);
  assert.deepEqual(output, [
    "Local Member configuration was saved, but synchronization failed. Run pnpm local:members:sync or pnpm dev to retry.",
  ]);
  assert.equal(output.join(" ").includes("@"), false);
});

test("sync treats a missing configuration as a successful no-op", async () => {
  const output: string[] = [];
  let synchronizations = 0;
  let prompts = 0;
  assert.equal(
    await runLocalMembersCli(["sync"], {
      prompt: async () => {
        prompts += 1;
        return "";
      },
      readConfiguration: async () => ({ status: "missing" }),
      requireEmpty: async () => undefined,
      stderr: (message) => output.push(message),
      stdout: (message) => output.push(message),
      synchronize: async () => {
        synchronizations += 1;
      },
      writeConfiguration: async () => undefined,
    }),
    0,
  );
  assert.equal(prompts, 0);
  assert.equal(synchronizations, 0);
  assert.deepEqual(output, [
    "Local Member configuration is not present; existing Member access was left unchanged.",
  ]);
});

test("require-empty bypasses configuration and emits only a fixed result", async () => {
  const output: string[] = [];
  let reads = 0;
  let preflights = 0;
  assert.equal(
    await runLocalMembersCli(["require-empty"], {
      prompt: async () => "",
      readConfiguration: async () => {
        reads += 1;
        return { status: "missing" };
      },
      requireEmpty: async () => {
        preflights += 1;
      },
      stderr: (message) => output.push(message),
      stdout: (message) => output.push(message),
      synchronize: async () => undefined,
      writeConfiguration: async () => undefined,
    }),
    0,
  );
  assert.equal(reads, 0);
  assert.equal(preflights, 1);
  assert.deepEqual(output, ["Local Member empty-allowlist preflight passed."]);

  output.length = 0;
  assert.equal(
    await runLocalMembersCli(["require-empty"], {
      prompt: async () => "",
      readConfiguration: async () => ({ status: "missing" }),
      requireEmpty: async () => {
        throw new Error("alpha@example.invalid private detail");
      },
      stderr: (message) => output.push(message),
      stdout: (message) => output.push(message),
      synchronize: async () => undefined,
      writeConfiguration: async () => undefined,
    }),
    1,
  );
  assert.deepEqual(output, [
    "Local tests require zero active Members. Run pnpm local:setup, then retry.",
  ]);
  assert.equal(output.join(" ").includes("@"), false);
});

test("root scripts preserve local Member synchronization and empty-test preflights", async () => {
  const manifest = JSON.parse(
    await readFile(new URL("../../package.json", import.meta.url), "utf8"),
  ) as { readonly scripts?: Readonly<Record<string, unknown>> };
  const scripts = manifest.scripts;

  assert.equal(
    scripts?.["local:members:configure"],
    "tsx scripts/members/local-members.ts configure",
  );
  assert.equal(
    scripts?.["local:members:sync"],
    "tsx scripts/members/local-members.ts sync",
  );
  assert.equal(
    scripts?.["local:members:require-empty"],
    "tsx scripts/members/local-members.ts require-empty",
  );
  assert.equal(
    scripts?.["dev:web"],
    "pnpm local:members:sync && pnpm --filter @provena/web dev",
  );
  assert.equal(
    scripts?.["test:e2e"],
    "tsx scripts/test/require-provider-free-ports.ts && pnpm local:members:require-empty && pnpm --filter @provena/web test:e2e",
  );
  assert.equal(
    scripts?.["test:e2e:production"],
    "tsx scripts/test/require-provider-free-ports.ts && pnpm local:members:require-empty && pnpm --filter @provena/web test:e2e:production",
  );
  assert.equal(
    scripts?.["test:e2e:development"],
    "tsx scripts/test/require-provider-free-ports.ts && pnpm local:members:require-empty && pnpm --filter @provena/web test:e2e:development",
  );
  assert.equal(
    scripts?.["test:auth-foundation"],
    "pnpm local:members:require-empty && tsx scripts/local/verify-auth-member-access.ts",
  );
  assert.equal(
    scripts?.["db:test"],
    "pnpm supabase:start && pnpm local:members:require-empty && tsx scripts/database/local-supabase-cli.ts test",
  );
});

test("the Playwright Auth worker checks for active Members while holding the local session", async () => {
  const runtimeSource = await readFile(
    new URL("../../apps/web/e2e/local-auth-runtime.ts", import.meta.url),
    "utf8",
  );
  const sessionIndex = runtimeSource.indexOf(
    "const prepared = prepareLocalSupabaseSession();",
  );
  const emptyCheckIndex = runtimeSource.indexOf(
    "await verifyEmptyMemberAllowlist();",
  );
  const readyIndex = runtimeSource.indexOf('kind: "ready"', emptyCheckIndex);

  assert.notEqual(sessionIndex, -1);
  assert.notEqual(emptyCheckIndex, -1);
  assert.notEqual(readyIndex, -1);
  assert.equal(sessionIndex < emptyCheckIndex, true);
  assert.equal(emptyCheckIndex < readyIndex, true);
  assert.match(runtimeSource, /await requireNoActiveLocalMembers\(\{/u);
});

test("CLI rejects arguments and failures with fixed PII-free output", async () => {
  const usageOutput: string[] = [];
  let reads = 0;
  assert.equal(
    await runLocalMembersCli(["sync", "unexpected"], {
      prompt: async () => "",
      readConfiguration: async () => {
        reads += 1;
        return { status: "missing" };
      },
      requireEmpty: async () => undefined,
      stderr: (message) => usageOutput.push(message),
      stdout: (message) => usageOutput.push(message),
      synchronize: async () => undefined,
      writeConfiguration: async () => undefined,
    }),
    2,
  );
  assert.equal(reads, 0);
  assert.deepEqual(usageOutput, [
    "Usage: pnpm local:members:configure | pnpm local:members:sync | pnpm local:members:require-empty",
  ]);

  const failureOutput: string[] = [];
  assert.equal(
    await runLocalMembersCli(["sync"], {
      prompt: async () => "",
      readConfiguration: async () => {
        throw new Error("gamma@example.invalid private detail");
      },
      requireEmpty: async () => undefined,
      stderr: (message) => failureOutput.push(message),
      stdout: (message) => failureOutput.push(message),
      synchronize: async () => undefined,
      writeConfiguration: async () => undefined,
    }),
    1,
  );
  assert.deepEqual(failureOutput, ["Local Member synchronization failed."]);
  assert.equal(failureOutput.join(" ").includes("@"), false);
});

test("uses only the fixed local owner connection after ready topology", async () => {
  const harness = syncHarness({ query: successfulNoOpQuery });
  await synchronizeLocalMembers(configuration, harness.dependencies);

  assert.deepEqual(harness.events.slice(0, 4), [
    "prepare-session",
    "verify-topology",
    "create-client",
    "connect",
  ]);
  assert.deepEqual(harness.clientConfigurations, [
    {
      application_name: "provena_local_member_sync",
      connectionString: resolveLocalDatabaseConnectionUrl(),
      connectionTimeoutMillis: 10_000,
      query_timeout: 30_000,
    },
  ]);
  assert.deepEqual(
    localMemberDatabaseClientConfig(),
    harness.clientConfigurations[0],
  );
  assert.deepEqual(harness.state(), { disposed: 1, ended: 1 });
});

test("creates missing and reactivates revoked configured Members without touching others", async () => {
  const harness = syncHarness({
    query: async (statement) => {
      if (statement.includes("for update")) {
        return [
          { email: configuredEmails[0], member_id: alphaId, status: "active" },
          { email: configuredEmails[1], member_id: betaId, status: "revoked" },
        ];
      }
      if (statement.startsWith("insert into app.members")) {
        return [{ member_id: gammaId }];
      }
      if (statement.startsWith("update app.members")) {
        return [{ member_id: betaId }];
      }
      if (statement.includes("member_row.status = 'active'")) {
        return configuredEmails.map((email) => ({ email }));
      }
      return [];
    },
  });

  await synchronizeLocalMembers(configuration, harness.dependencies);
  const statements = harness.queries.map(({ statement }) => statement);
  assert.deepEqual(statements.slice(0, 6), [
    "begin",
    "set local role provena_migrator",
    "set local search_path = ''",
    "set local lock_timeout = '2s'",
    "set local statement_timeout = '10s'",
    "lock table app.members in share row exclusive mode",
  ]);
  const update = harness.queries.find(({ statement }) =>
    statement.startsWith("update app.members"),
  );
  assert.deepEqual(update?.parameters, [betaId]);
  assert.match(update?.statement ?? "", /auth_user_id = null/u);
  assert.match(update?.statement ?? "", /display_name = null/u);
  assert.match(update?.statement ?? "", /avatar_url = null/u);
  assert.match(update?.statement ?? "", /last_authenticated_at = null/u);
  assert.match(
    update?.statement ?? "",
    /lock_version = member_row[.]lock_version \+ 1/u,
  );
  const insert = harness.queries.find(({ statement }) =>
    statement.startsWith("insert into app.members"),
  );
  assert.deepEqual(insert?.parameters, [configuredEmails[2]]);
  const auditParameters = harness.queries
    .filter(({ statement }) =>
      statement.startsWith("insert into app.audit_events"),
    )
    .map(({ parameters }) => parameters);
  assert.deepEqual(auditParameters, [
    ["member.local_allowlist_reactivated", betaId, "revoked"],
    ["member.local_allowlist_created", gammaId, null],
  ]);
  assert.equal(
    statements.some((statement) => /\bdelete\b/iu.test(statement)),
    false,
  );
  assert.equal(
    statements.some((statement) => statement.includes(unrelatedId)),
    false,
  );
  const verification = harness.queries.find(({ statement }) =>
    statement.includes("member_row.status = 'active'"),
  );
  assert.match(
    verification?.statement ?? "",
    /order by member_row[.]email::text collate pg_catalog[.]"C"/u,
  );
  for (const email of configuredEmails) {
    assert.equal(
      statements.some((statement) => statement.includes(email)),
      false,
    );
  }
  const auditStatements = statements.filter((statement) =>
    statement.startsWith("insert into app.audit_events"),
  );
  assert.equal(
    auditStatements.every(
      (statement) =>
        statement.includes("'system'::app.actor_kind") &&
        statement.includes("jsonb_build_object('status'") &&
        !statement.includes("email"),
    ),
    true,
  );
  assert.equal(statements.at(-1), "commit");
});

test("repeated synchronization preserves active bindings and emits no audits", async () => {
  const harness = syncHarness({ query: successfulNoOpQuery });
  await synchronizeLocalMembers(configuration, harness.dependencies);
  await synchronizeLocalMembers(configuration, harness.dependencies);

  const statements = harness.queries.map(({ statement }) => statement);
  assert.equal(
    statements.some(
      (statement) =>
        statement.startsWith("update app.members") ||
        statement.startsWith("insert into app.members") ||
        statement.startsWith("insert into app.audit_events") ||
        /\bdelete\b/iu.test(statement),
    ),
    false,
  );
  assert.equal(harness.state().disposed, 2);
  assert.equal(harness.state().ended, 2);
});

test("unsafe or malformed topology never creates a database client", async () => {
  for (const topology of [
    { state: "unsafe" },
    { failure: "docker" },
    { extra: true, state: "ready" },
  ]) {
    const harness = syncHarness({
      query: successfulNoOpQuery,
      topology,
    });
    await assert.rejects(
      synchronizeLocalMembers(configuration, harness.dependencies),
      /Local Member synchronization failed[.]/u,
    );
    assert.deepEqual(harness.clientConfigurations, []);
    assert.deepEqual(harness.state(), { disposed: 1, ended: 0 });
  }
});

test("rolls back, closes, and sanitizes database failures", async () => {
  const harness = syncHarness({
    query: async (statement) => {
      if (statement.includes("for update")) return [];
      if (statement.startsWith("insert into app.members")) {
        throw new Error("alpha@example.invalid private database detail");
      }
      return [];
    },
  });

  await assert.rejects(
    synchronizeLocalMembers(configuration, harness.dependencies),
    (error: unknown) => {
      assert.equal(error instanceof Error, true);
      if (!(error instanceof Error)) return false;
      assert.equal(error.message, "Local Member synchronization failed.");
      assert.equal(error.message.includes("@"), false);
      return true;
    },
  );
  assert.equal(harness.queries.at(-1)?.statement, "rollback");
  assert.deepEqual(harness.state(), { disposed: 1, ended: 1 });
});

test("verification must return all three configured active Members before commit", async () => {
  const harness = syncHarness({
    query: async (statement) => {
      if (statement.includes("for update")) {
        return rowsForConfiguredActiveMembers();
      }
      if (statement.includes("member_row.status = 'active'")) {
        return configuredEmails.slice(0, 2).map((email) => ({ email }));
      }
      return [];
    },
  });
  await assert.rejects(
    synchronizeLocalMembers(configuration, harness.dependencies),
  );
  assert.equal(harness.queries.at(-1)?.statement, "rollback");
  assert.equal(
    harness.queries.some(({ statement }) => statement === "commit"),
    false,
  );
});

test("require-empty uses one read-only active-count query and the fixed local connection", async () => {
  const harness = syncHarness({
    query: async (statement) =>
      statement.includes("active_member_count")
        ? [{ active_member_count: "0" }]
        : [],
  });
  await requireEmptyLocalMembers(harness.dependencies);

  assert.deepEqual(
    harness.queries.map(({ statement }) => statement),
    [
      "begin transaction read only",
      "set local role provena_migrator",
      "set local search_path = ''",
      "set local lock_timeout = '2s'",
      "set local statement_timeout = '10s'",
      `select pg_catalog.count(*)::text as active_member_count
     from app.members as member_row
     where member_row.status = 'active'::app.member_status`,
      "commit",
    ],
  );
  assert.deepEqual(harness.clientConfigurations, [
    localMemberDatabaseClientConfig(),
  ]);
  const countQuery = harness.queries.find(({ statement }) =>
    statement.includes("active_member_count"),
  );
  assert.equal(countQuery?.parameters, undefined);
  assert.equal(countQuery?.statement.includes("email"), false);
  assert.deepEqual(harness.state(), { disposed: 1, ended: 1 });
});

test("require-empty rolls back and cleans up when an active Member exists", async () => {
  const harness = syncHarness({
    query: async (statement) =>
      statement.includes("active_member_count")
        ? [{ active_member_count: "1" }]
        : [],
  });
  await assert.rejects(
    requireEmptyLocalMembers(harness.dependencies),
    (error: unknown) => {
      assert.equal(error instanceof Error, true);
      if (!(error instanceof Error)) return false;
      assert.equal(
        error.message,
        "Local tests require zero active Members. Run pnpm local:setup, then retry.",
      );
      return true;
    },
  );
  assert.equal(harness.queries.at(-1)?.statement, "rollback");
  assert.equal(
    harness.queries.some(({ statement }) => statement === "commit"),
    false,
  );
  assert.deepEqual(harness.state(), { disposed: 1, ended: 1 });
});

test("require-empty fails closed before connecting when topology is not exactly ready", async () => {
  const harness = syncHarness({
    query: successfulNoOpQuery,
    topology: { extra: true, state: "ready" },
  });
  await assert.rejects(requireEmptyLocalMembers(harness.dependencies));
  assert.deepEqual(harness.clientConfigurations, []);
  assert.deepEqual(harness.state(), { disposed: 1, ended: 0 });
});
