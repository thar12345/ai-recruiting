import assert from "node:assert/strict";
import type { SpawnSyncOptionsWithStringEncoding } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { platform, tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

import { localSupabaseEnvironment } from "./supabase-cli.js";
import {
  createIsolatedSupabaseHome,
  localSupabaseIdentity,
  resolveLocalSupabaseIdentity,
  type IsolatedSupabaseHome,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";
import {
  localSupabaseApiPort,
  localSupabaseDatabasePort,
  localSupabaseShadowDatabasePort,
  localSupabaseSmtpPort,
  localSupabaseStudioPort,
  prepareLocalSupabaseRuntime,
  type LocalSupabaseCommandOptions,
  type LocalSupabaseRuntimeDependencies,
  type LocalSupabaseRuntimePreparation,
  type LocalSupabaseSpawnResult,
} from "./supabase-runtime.js";

const fakeSupabaseExecutable = path.join(
  path.parse(fileURLToPath(import.meta.url)).root,
  "runtime",
  platform() === "win32" ? "pinned-supabase.exe" : "pinned-supabase",
);

interface SpawnCall {
  readonly arguments_: readonly string[];
  readonly command: string;
  readonly options: SpawnSyncOptionsWithStringEncoding;
}

interface HarnessOptions {
  readonly dockerEndpoint?: string;
  readonly dockerEndpointPlatform?: NodeJS.Platform;
  readonly dockerOperatingSystem?: string;
  readonly dockerVersion?: string;
  readonly environment?: (
    identity: LocalSupabaseIdentity,
    homeDirectory: string,
  ) => NodeJS.ProcessEnv;
  readonly environmentError?: Error;
  readonly executable?: string;
  readonly executableError?: Error;
  readonly home?: IsolatedSupabaseHome;
  readonly homeError?: Error;
  readonly hostProbeError?: Error;
  readonly hostProbeSupported?: boolean;
  readonly inheritedEnvironment?: NodeJS.ProcessEnv;
  readonly response?: (call: SpawnCall) => LocalSupabaseSpawnResult | undefined;
}

function result(stdout = "", status = 0): LocalSupabaseSpawnResult {
  return { signal: null, status, stdout };
}

function ownedEnvironment(
  identity: LocalSupabaseIdentity,
  homeDirectory: string,
  inheritedEnvironment: NodeJS.ProcessEnv = {},
): NodeJS.ProcessEnv {
  return localSupabaseEnvironment(
    {
      apiPort: localSupabaseApiPort,
      databasePort: localSupabaseDatabasePort,
      homeDirectory,
      projectId: identity.projectId,
      shadowPort: localSupabaseShadowDatabasePort,
      smtpPort: localSupabaseSmtpPort,
      studioPort: localSupabaseStudioPort,
    },
    inheritedEnvironment,
  );
}

function defaultResponse(
  call: SpawnCall,
  endpoint: string,
  dockerVersion: string,
  operatingSystem: string,
): LocalSupabaseSpawnResult {
  if (call.command !== "docker") return result("captured command output");
  if (call.arguments_[0] === "context" && call.arguments_[1] === "show") {
    return result("desktop-linux\n");
  }
  if (call.arguments_[0] === "context" && call.arguments_[1] === "inspect") {
    return result(`${JSON.stringify(endpoint)}\n`);
  }
  if (call.arguments_[0] === "version") {
    return result(
      `${JSON.stringify(dockerVersion)}|${JSON.stringify(dockerVersion)}\n`,
    );
  }
  if (call.arguments_[0] === "info") {
    return result(`linux\t${operatingSystem}\n`);
  }
  throw new Error("unexpected command");
}

function createHarness(t: TestContext, options: HarnessOptions = {}) {
  const calls: SpawnCall[] = [];
  const homes: IsolatedSupabaseHome[] = [];
  const identities: LocalSupabaseIdentity[] = [];
  const endpointPlatform = options.dockerEndpointPlatform ?? platform();
  const endpoint =
    options.dockerEndpoint ??
    (endpointPlatform === "win32"
      ? "npipe:////./pipe/docker_engine"
      : "unix:///var/run/docker.sock");

  const dependencies: LocalSupabaseRuntimeDependencies = {
    createSupabaseHome: () => {
      if (options.homeError !== undefined) throw options.homeError;
      const home = options.home ?? createIsolatedSupabaseHome();
      homes.push(home);
      t.after(() => home.dispose());
      return home;
    },
    dockerEndpointPlatform: endpointPlatform,
    hostProbeSupported: () => {
      if (options.hostProbeError !== undefined) throw options.hostProbeError;
      return options.hostProbeSupported ?? true;
    },
    spawn: (command, arguments_, spawnOptions) => {
      const call = { arguments_, command, options: spawnOptions };
      calls.push(call);
      return (
        options.response?.(call) ??
        defaultResponse(
          call,
          endpoint,
          options.dockerVersion ?? "29.0.0",
          options.dockerOperatingSystem ?? "Docker Desktop",
        )
      );
    },
    supabaseEnvironment: (identity, homeDirectory) => {
      identities.push(identity);
      if (options.environmentError !== undefined) {
        throw options.environmentError;
      }
      return (
        options.environment?.(identity, homeDirectory) ??
        ownedEnvironment(identity, homeDirectory, options.inheritedEnvironment)
      );
    },
    supabaseExecutable: () => {
      if (options.executableError !== undefined) {
        throw options.executableError;
      }
      return options.executable ?? fakeSupabaseExecutable;
    },
  };
  return { calls, dependencies, homes, identities };
}

function assertPrepared(
  preparation: LocalSupabaseRuntimePreparation,
): asserts preparation is Extract<
  LocalSupabaseRuntimePreparation,
  { readonly runtime: unknown }
> {
  assert.equal("runtime" in preparation, true);
}

test("keeps runtime-owned ports aligned with tracked Supabase config", () => {
  const configuration = readFileSync(
    new URL("../../supabase/config.toml", import.meta.url),
    "utf8",
  );
  let section = "";
  const values = new Map<string, number>();
  for (const rawLine of configuration.split("\n")) {
    const line = rawLine.trim();
    const sectionMatch = /^\[([^\]]+)\]$/u.exec(line);
    if (sectionMatch?.[1] !== undefined) {
      section = sectionMatch[1];
      continue;
    }
    const valueMatch = /^([a-z_]+)\s*=\s*(\d+)$/u.exec(line);
    if (valueMatch?.[1] !== undefined && valueMatch[2] !== undefined) {
      values.set(`${section}.${valueMatch[1]}`, Number(valueMatch[2]));
    }
  }
  assert.deepEqual(
    Object.fromEntries(
      [
        "api.port",
        "db.port",
        "db.shadow_port",
        "studio.port",
        "local_smtp.port",
      ].map((name) => [name, values.get(name)]),
    ),
    {
      "api.port": localSupabaseApiPort,
      "db.port": localSupabaseDatabasePort,
      "db.shadow_port": localSupabaseShadowDatabasePort,
      "local_smtp.port": localSupabaseSmtpPort,
      "studio.port": localSupabaseStudioPort,
    },
  );
});

test("pins one identity, home, endpoint, and execution profile", (t) => {
  let suppliedEnvironment: NodeJS.ProcessEnv | undefined;
  const harness = createHarness(t, {
    dockerEndpoint: "unix:///private/var/run/docker.sock",
    dockerEndpointPlatform: "darwin",
    environment: (identity, homeDirectory) => {
      suppliedEnvironment = ownedEnvironment(identity, homeDirectory, {
        docker_cert_path: "/other/certs",
        DOCKER_CONTEXT: "remote",
        DOCKER_HOST: "tcp://remote.invalid:2376",
        Git_Work_Tree: "/other/worktree",
        PATH: "/runtime/bin",
        Supabase_Access_Token: "must-not-be-forwarded",
        SUPABASE_PROJECT_ID: "other-project",
        SUPABASE_USE_PG_DELTA_NEXT: "0",
      });
      return suppliedEnvironment;
    },
  });
  const callerIdentity = { ...localSupabaseIdentity };
  const preparation = prepareLocalSupabaseRuntime(
    harness.dependencies,
    callerIdentity,
  );
  assertPrepared(preparation);
  const { runtime } = preparation;
  const homeDirectory = harness.homes[0]?.directory;
  assert.notEqual(homeDirectory, undefined);

  assert.equal(Object.isFrozen(preparation), true);
  assert.deepEqual(runtime.identity, localSupabaseIdentity);
  assert.equal(Object.isFrozen(runtime.identity), true);
  assert.equal(Object.isFrozen(runtime), true);
  assert.equal(Object.isFrozen(runtime.docker), true);
  assert.equal(runtime.desktop, true);
  assert.deepEqual(harness.identities, [runtime.identity]);
  assert.deepEqual(
    harness.calls.slice(0, 4).map(({ arguments_, command }) => ({
      arguments_,
      command,
    })),
    [
      { arguments_: ["context", "show"], command: "docker" },
      {
        arguments_: [
          "context",
          "inspect",
          "desktop-linux",
          "--format",
          "{{json .Endpoints.docker.Host}}",
        ],
        command: "docker",
      },
      {
        arguments_: [
          "version",
          "--format",
          "{{json .Client.Version}}|{{json .Server.Version}}",
        ],
        command: "docker",
      },
      {
        arguments_: ["info", "--format", "{{.OSType}}\t{{.OperatingSystem}}"],
        command: "docker",
      },
    ],
  );
  for (const [index, call] of harness.calls.entries()) {
    assert.equal(call.options.cwd, runtime.identity.workdir);
    assert.equal(call.options.shell, false);
    assert.equal(call.options.timeout, 10_000);
    assert.equal(call.options.maxBuffer, 16_384);
    assert.equal(call.options.env?.PATH, "/runtime/bin");
    assert.equal(call.options.env?.SUPABASE_HOME, homeDirectory);
    assert.equal(
      call.options.env?.DOCKER_HOST,
      index < 2 ? undefined : "unix:///private/var/run/docker.sock",
    );
    assert.equal(
      Object.keys(call.options.env ?? {}).some(
        (name) => name.toLowerCase() === "supabase_access_token",
      ),
      false,
    );
  }

  const exposedEnvironment = harness.calls[0]?.options.env;
  if (exposedEnvironment !== undefined) {
    exposedEnvironment.DOCKER_HOST = "tcp://mutated.invalid:2376";
    exposedEnvironment.SUPABASE_PROJECT_ID = "mutated-project";
  }
  if (suppliedEnvironment !== undefined) {
    suppliedEnvironment.DOCKER_HOST = "tcp://mutated.invalid:2376";
    suppliedEnvironment.SUPABASE_PROJECT_ID = "mutated-project";
  }
  callerIdentity.workdir = path.parse(runtime.identity.workdir).root;
  callerIdentity.projectId = "mutated-project";
  callerIdentity.networkId = "mutated-network";

  const operations = [
    [
      "diff",
      [
        "--output-format",
        "json",
        "db",
        "diff",
        "--from",
        "migrations",
        "--to",
        "local",
        "--schema",
        "app,private",
        "--use-pg-delta",
        "--strict-coverage",
      ],
      600_000,
      ["ignore", "pipe", "ignore"],
    ],
    ["start", ["start"], 1_800_000, ["ignore", "ignore", "ignore"]],
    [
      "stop",
      ["stop", "--project-id", runtime.identity.projectId],
      120_000,
      ["ignore", "ignore", "ignore"],
    ],
    [
      "status",
      ["status", "--output", "json"],
      30_000,
      ["ignore", "pipe", "ignore"],
    ],
    [
      "reset",
      ["db", "reset", "--local"],
      600_000,
      ["inherit", "inherit", "inherit"],
    ],
    [
      "test",
      ["test", "db", "--local"],
      600_000,
      ["inherit", "inherit", "inherit"],
    ],
  ] as const;
  for (const [operation] of operations) {
    const hostileOptions = {
      cwd: path.parse(runtime.identity.workdir).root,
      env: { DOCKER_HOST: "tcp://caller.invalid:2376" },
      shell: true,
      stdio: "inherit",
    } as LocalSupabaseCommandOptions;
    const command = runtime.runSupabase(operation, hostileOptions);
    assert.equal(command.status, 0);
    assert.equal(
      command.stdout,
      operation === "diff" || operation === "status"
        ? "captured command output"
        : null,
    );
  }

  const commandCalls = harness.calls.slice(4);
  for (const [index, call] of commandCalls.entries()) {
    const operation = operations[index];
    if (operation === undefined) throw new Error("missing operation fixture");
    assert.deepEqual(call.arguments_, [
      "--workdir",
      runtime.identity.workdir,
      "--network-id",
      runtime.identity.networkId,
      ...operation[1],
    ]);
    assert.equal(call.command, fakeSupabaseExecutable);
    assert.equal(call.options.cwd, runtime.identity.workdir);
    assert.equal(
      call.options.env?.DOCKER_HOST,
      "unix:///private/var/run/docker.sock",
    );
    assert.equal(call.options.env?.SUPABASE_HOME, homeDirectory);
    assert.equal(
      call.options.env?.SUPABASE_PROJECT_ID,
      runtime.identity.projectId,
    );
    assert.equal(
      call.options.env?.SUPABASE_USE_PG_DELTA_NEXT,
      operation[0] === "diff" ? "1" : undefined,
    );
    assert.equal(call.options.killSignal, "SIGKILL");
    assert.equal(call.options.timeout, operation[2]);
    assert.deepEqual(call.options.stdio, operation[3]);
    if (operation[0] === "diff") {
      assert.equal(call.options.maxBuffer, 16 * 1_024 * 1_024);
    } else if (operation[0] === "status") {
      assert.equal(call.options.maxBuffer, 65_536);
    }
  }

  assert.equal(runtime.dispose(), true);
  assert.equal(existsSync(homeDirectory ?? ""), false);
  const callCount = harness.calls.length;
  const afterDispose = runtime.runSupabase("status");
  assert.equal(afterDispose.status, null);
  assert.equal(
    afterDispose.error?.message,
    "The local process could not be started.",
  );
  assert.deepEqual(runtime.docker.inspectNetwork(), { failure: "docker" });
  assert.equal(runtime.docker.createNetwork(), false);
  assert.deepEqual(runtime.docker.inspectProjectContainers(), {
    failure: "docker",
  });
  assert.equal(runtime.docker.removeProjectContainers(), false);
  assert.equal(harness.calls.length, callCount);
});

test("binds Docker inventory to the same pinned runtime as the network", (t) => {
  const endpoint =
    platform() === "win32"
      ? "npipe:////./pipe/docker_engine"
      : "unix:///var/run/docker.sock";
  const harness = createHarness(t, {
    dockerEndpoint: endpoint,
    response: (call) => {
      if (call.command !== "docker") return undefined;
      if (
        (call.arguments_[0] === "network" && call.arguments_[1] === "ls") ||
        call.arguments_[0] === "ps"
      ) {
        return result();
      }
      return undefined;
    },
  });
  const preparation = prepareLocalSupabaseRuntime(harness.dependencies);
  assertPrepared(preparation);

  assert.deepEqual(preparation.runtime.docker.inspectNetwork(), {
    state: "absent",
  });
  const call = harness.calls.at(-1);
  assert.deepEqual(call?.arguments_, [
    "network",
    "ls",
    "--filter",
    `name=^${localSupabaseIdentity.networkId}$`,
    "--no-trunc",
    "--format",
    "{{.ID}}\t{{.Name}}",
  ]);
  assert.equal(call?.command, "docker");
  assert.equal(call?.options.cwd, localSupabaseIdentity.workdir);
  assert.equal(call?.options.env?.DOCKER_HOST, endpoint);
  assert.equal(call?.options.killSignal, "SIGKILL");
  assert.equal(call?.options.maxBuffer, 65_536);
  assert.equal(call?.options.shell, false);
  assert.deepEqual(call?.options.stdio, ["ignore", "pipe", "ignore"]);
  assert.equal(call?.options.timeout, 30_000);
  assert.deepEqual(preparation.runtime.docker.inspectProjectContainers(), {
    state: "absent",
  });
  const containerCall = harness.calls.at(-1);
  assert.deepEqual(containerCall?.arguments_, [
    "ps",
    "--all",
    "--filter",
    `label=com.supabase.cli.project=${localSupabaseIdentity.projectId}`,
    "--no-trunc",
    "--format",
    "{{.ID}}",
  ]);
  assert.equal(containerCall?.command, "docker");
  assert.equal(containerCall?.options.cwd, localSupabaseIdentity.workdir);
  assert.equal(containerCall?.options.env?.DOCKER_HOST, endpoint);
  assert.equal(containerCall?.options.killSignal, "SIGKILL");
  assert.equal(containerCall?.options.maxBuffer, 65_536);
  assert.equal(containerCall?.options.shell, false);
  assert.deepEqual(containerCall?.options.stdio, ["ignore", "pipe", "ignore"]);
  assert.equal(containerCall?.options.timeout, 30_000);
  assert.equal(preparation.runtime.dispose(), true);
});

test("binds exact container cleanup to the pinned Docker runtime", (t) => {
  const endpoint =
    platform() === "win32"
      ? "npipe:////./pipe/docker_engine"
      : "unix:///var/run/docker.sock";
  const containerId = "a".repeat(64);
  const networkId = "b".repeat(64);
  let present = true;
  const harness = createHarness(t, {
    dockerEndpoint: endpoint,
    response: (call) => {
      if (call.command !== "docker") return undefined;
      if (call.arguments_[0] === "ps") {
        return result(present ? `${containerId}\n` : "");
      }
      if (
        call.arguments_[0] === "container" &&
        call.arguments_[1] === "inspect"
      ) {
        return result(
          `${[
            containerId,
            `/supabase_db_${localSupabaseIdentity.projectId}`,
            "running",
            localSupabaseIdentity.projectId,
            localSupabaseIdentity.projectId,
            localSupabaseIdentity.workdir,
            {
              [localSupabaseIdentity.networkId]: { NetworkID: networkId },
            },
            {},
          ]
            .map((value) => JSON.stringify(value))
            .join("\t")}\n`,
        );
      }
      if (call.arguments_[0] === "container" && call.arguments_[1] === "stop") {
        return result();
      }
      if (call.arguments_[0] === "container" && call.arguments_[1] === "rm") {
        present = false;
        return result();
      }
      return undefined;
    },
  });
  const preparation = prepareLocalSupabaseRuntime(harness.dependencies);
  assertPrepared(preparation);

  assert.equal(preparation.runtime.docker.removeProjectContainers(), true);
  const lifecycleCalls = harness.calls.slice(4);
  assert.deepEqual(
    lifecycleCalls.map(({ arguments_ }) => arguments_),
    [
      [
        "ps",
        "--all",
        "--filter",
        `label=com.supabase.cli.project=${localSupabaseIdentity.projectId}`,
        "--no-trunc",
        "--format",
        "{{.ID}}",
      ],
      [
        "container",
        "inspect",
        "--format",
        [
          "{{json .Id}}",
          "{{json .Name}}",
          "{{json .State.Status}}",
          '{{json (index .Config.Labels "com.supabase.cli.project")}}',
          '{{json (index .Config.Labels "com.docker.compose.project")}}',
          '{{json (index .Config.Labels "com.supabase.cli.workdir")}}',
          "{{json .NetworkSettings.Networks}}",
          "{{json .NetworkSettings.Ports}}",
        ].join("\t"),
        containerId,
      ],
      [
        "ps",
        "--all",
        "--filter",
        `label=com.supabase.cli.project=${localSupabaseIdentity.projectId}`,
        "--no-trunc",
        "--format",
        "{{.ID}}",
      ],
      ["container", "stop", "--timeout", "10", containerId],
      ["container", "rm", "--force", containerId],
      [
        "ps",
        "--all",
        "--filter",
        `label=com.supabase.cli.project=${localSupabaseIdentity.projectId}`,
        "--no-trunc",
        "--format",
        "{{.ID}}",
      ],
    ],
  );
  for (const call of lifecycleCalls) {
    assert.equal(call.command, "docker");
    assert.equal(call.options.cwd, localSupabaseIdentity.workdir);
    assert.equal(call.options.env?.DOCKER_HOST, endpoint);
    assert.equal(call.options.killSignal, "SIGKILL");
    assert.equal(call.options.shell, false);
    assert.equal(call.options.timeout, 30_000);
  }
  assert.equal(preparation.runtime.dispose(), true);
});

test("snapshots the process runner once for the runtime lifetime", (t) => {
  const harness = createHarness(t);
  const initialSpawn = harness.dependencies.spawn;
  let selectedSpawn = initialSpawn;
  let getterReads = 0;
  let replacementCalls = 0;
  Object.defineProperty(harness.dependencies, "spawn", {
    configurable: true,
    get: () => {
      getterReads += 1;
      return selectedSpawn;
    },
  });

  const preparation = prepareLocalSupabaseRuntime(harness.dependencies);
  assertPrepared(preparation);
  selectedSpawn = () => {
    replacementCalls += 1;
    return result("replacement runner");
  };
  const callCount = harness.calls.length;
  const command = preparation.runtime.runSupabase("status");

  assert.equal(getterReads, 1);
  assert.equal(replacementCalls, 0);
  assert.equal(harness.calls.length, callCount + 1);
  assert.equal(command.stdout, "captured command output");
  assert.equal(preparation.runtime.dispose(), true);
});

test("does not give the host probe access to Docker execution", (t) => {
  const harness = createHarness(t);
  let injectedCalls = 0;
  let receivedDockerCapability = false;
  let receivedInertReceiver = false;
  Object.defineProperty(harness.dependencies, "hostProbeSupported", {
    value: function (this: unknown) {
      receivedInertReceiver =
        typeof this === "object" &&
        this !== null &&
        Object.isFrozen(this) &&
        Object.getPrototypeOf(this) === null;
      if (typeof this === "object" && this !== null && "spawn" in this) {
        receivedDockerCapability = true;
        Reflect.set(this, "spawn", () => {
          injectedCalls += 1;
          return result("injected runner");
        });
      }
      return true;
    },
  });

  const preparation = prepareLocalSupabaseRuntime(harness.dependencies);
  assertPrepared(preparation);
  assert.equal(receivedInertReceiver, true);
  assert.equal(receivedDockerCapability, false);
  assert.equal(injectedCalls, 0);
  assert.equal(harness.calls.length, 4);
  assert.equal(preparation.runtime.dispose(), true);
});

test("revalidates worktree identity before the first Docker probe", (t) => {
  const worktree = mkdtempSync(
    path.join(tmpdir(), "provena-runtime-identity-"),
  );
  const packageMarker = path.join(worktree, "package.json");
  mkdirSync(path.join(worktree, "supabase"));
  writeFileSync(packageMarker, "{}\n");
  writeFileSync(
    path.join(worktree, "supabase", "config.toml"),
    'project_id = "test"\n',
  );
  t.after(() => rmSync(worktree, { force: true, recursive: true }));
  const identity = resolveLocalSupabaseIdentity(worktree);
  const harness = createHarness(t, {
    environment: (ownedIdentity, homeDirectory) => {
      rmSync(packageMarker);
      return ownedEnvironment(ownedIdentity, homeDirectory);
    },
  });

  assert.deepEqual(
    prepareLocalSupabaseRuntime(harness.dependencies, identity),
    { failure: "environment" },
  );
  assert.deepEqual(harness.calls, []);
  assert.equal(
    harness.homes.every(({ directory }) => !existsSync(directory)),
    true,
  );
});

test("fails closed by category and removes every allocated home", async (t) => {
  const identityHarness = createHarness(t);
  assert.deepEqual(
    prepareLocalSupabaseRuntime(identityHarness.dependencies, {
      ...localSupabaseIdentity,
      projectId: "provena-os-00000000000000000000000000000",
    }),
    { failure: "identity" },
  );
  assert.deepEqual(identityHarness.calls, []);

  const failures = [
    {
      expected: "executable",
      options: { executableError: new Error("sensitive executable path") },
    },
    { expected: "executable", options: { executable: "relative/supabase" } },
    {
      expected: "home",
      options: { homeError: new Error("sensitive temporary path") },
    },
    {
      expected: "docker",
      options: { hostProbeError: new Error("sensitive host details") },
    },
    { expected: "docker", options: { hostProbeSupported: false } },
    { expected: "docker", options: { dockerVersion: "28.3.2" } },
  ] as const;
  for (const [index, fixture] of failures.entries()) {
    await t.test(`failure ${index}`, (nested) => {
      const harness = createHarness(nested, fixture.options);
      assert.deepEqual(prepareLocalSupabaseRuntime(harness.dependencies), {
        failure: fixture.expected,
      });
      assert.equal(
        harness.homes.every(({ directory }) => !existsSync(directory)),
        true,
      );
    });
  }

  for (const property of [
    "dockerEndpointPlatform",
    "hostProbeSupported",
    "spawn",
  ] as const) {
    await t.test(`throwing ${property} property`, (nested) => {
      const harness = createHarness(nested);
      Object.defineProperty(harness.dependencies, property, {
        get: () => {
          throw new Error("sensitive Docker dependency failure");
        },
      });
      assert.deepEqual(prepareLocalSupabaseRuntime(harness.dependencies), {
        failure: "docker",
      });
      assert.deepEqual(harness.homes, []);
      assert.deepEqual(harness.calls, []);
    });
  }

  const environmentFailures: HarnessOptions[] = [
    { environmentError: new Error("sensitive environment value") },
    {
      environment: (identity, homeDirectory) => ({
        ...ownedEnvironment(identity, homeDirectory),
        DOCKER_HOST: "tcp://remote.invalid:2376",
      }),
    },
    {
      environment: (identity, homeDirectory) => ({
        ...ownedEnvironment(identity, homeDirectory),
        SUPABASE_PROJECT_ID: "another-project",
      }),
    },
    {
      environment: (identity, homeDirectory) => {
        const environment = ownedEnvironment(identity, homeDirectory);
        delete environment.SUPABASE_STUDIO_PORT;
        return environment;
      },
    },
    {
      environment: (identity, homeDirectory) => ({
        ...ownedEnvironment(identity, homeDirectory),
        PATH: undefined,
      }),
    },
    {
      environment: (identity, homeDirectory) => {
        writeFileSync(
          path.join(homeDirectory, "access-token"),
          "planted-token",
        );
        return ownedEnvironment(identity, homeDirectory);
      },
    },
  ];
  for (const [index, options] of environmentFailures.entries()) {
    await t.test(`environment failure ${index}`, (nested) => {
      const harness = createHarness(nested, options);
      assert.deepEqual(prepareLocalSupabaseRuntime(harness.dependencies), {
        failure: "environment",
      });
      assert.equal(
        harness.homes.every(({ directory }) => !existsSync(directory)),
        true,
      );
      assert.deepEqual(harness.calls, []);
    });
  }
});

test("rechecks isolated state after Docker preflight", (t) => {
  let homeDirectory = "";
  const harness = createHarness(t, {
    environment: (identity, directory) => {
      homeDirectory = directory;
      return ownedEnvironment(identity, directory);
    },
    response: (call) => {
      if (call.command === "docker" && call.arguments_[0] === "info") {
        writeFileSync(
          path.join(homeDirectory, "access-token"),
          "planted-token",
        );
      }
      return undefined;
    },
  });
  assert.deepEqual(prepareLocalSupabaseRuntime(harness.dependencies), {
    failure: "docker",
  });
  assert.equal(existsSync(homeDirectory), false);
});

test("rejects invalid operations and snapshots timeout exactly once", (t) => {
  const harness = createHarness(t);
  const preparation = prepareLocalSupabaseRuntime(harness.dependencies);
  assertPrepared(preparation);
  const preparedCallCount = harness.calls.length;
  for (const [operation, timeout] of [
    ["diff", 600_001],
    ["start", 1_800_001],
    ["stop", 120_001],
    ["status", 30_001],
    ["reset", 600_001],
    ["test", 600_001],
    ["start", 0],
    ["start", 1.5],
  ] as const) {
    const command = preparation.runtime.runSupabase(operation, { timeout });
    assert.equal(command.status, null);
    assert.equal(
      command.error?.message,
      "The local process could not be started.",
    );
  }
  assert.equal(
    preparation.runtime.runSupabase("hosted-command" as "start").status,
    null,
  );
  assert.equal(
    preparation.runtime.runSupabase(
      "start",
      null as unknown as LocalSupabaseCommandOptions,
    ).status,
    null,
  );
  assert.equal(harness.calls.length, preparedCallCount);

  let timeoutReads = 0;
  const getterOptions = {
    get timeout() {
      timeoutReads += 1;
      return timeoutReads === 1 ? 1_000 : 1_800_001;
    },
  };
  assert.equal(
    preparation.runtime.runSupabase("start", getterOptions).status,
    0,
  );
  assert.equal(timeoutReads, 1);
  assert.equal(harness.calls.at(-1)?.options.timeout, 1_000);
  assert.equal(preparation.runtime.dispose(), true);
});

test("snapshots results and redacts thrown, returned, and malformed failures", (t) => {
  let failureMode:
    | "bad-signal"
    | "getters"
    | "none"
    | "return"
    | "signal"
    | "command-failure"
    | "throw" = "none";
  const reads = { error: 0, signal: 0, status: 0, stdout: 0 };
  const harness = createHarness(t, {
    response: (call) => {
      if (call.command !== fakeSupabaseExecutable) return undefined;
      if (failureMode === "throw") {
        throw new Error("sensitive executable failure");
      }
      if (failureMode === "return") {
        return {
          error: new Error("sensitive returned failure"),
          signal: null,
          status: null,
          stdout: "sensitive returned output",
        };
      }
      if (failureMode === "command-failure") {
        return {
          signal: null,
          status: 1,
          stdout: "credential-bearing partial status",
        };
      }
      if (failureMode === "signal" || failureMode === "bad-signal") {
        return {
          signal:
            failureMode === "signal"
              ? "SIGTERM"
              : ("sensitive invalid signal" as NodeJS.Signals),
          status: null,
          stdout: "credential-bearing interrupted output",
        };
      }
      if (failureMode === "getters") {
        return {
          get error() {
            reads.error += 1;
            return reads.error === 1 ? undefined : new Error("changed error");
          },
          get signal() {
            reads.signal += 1;
            return reads.signal === 1 ? null : "SIGTERM";
          },
          get status() {
            reads.status += 1;
            return reads.status === 1 ? 0 : null;
          },
          get stdout() {
            reads.stdout += 1;
            return reads.stdout === 1 ? "captured" : "changed output";
          },
        } as unknown as LocalSupabaseSpawnResult;
      }
      return undefined;
    },
  });
  const preparation = prepareLocalSupabaseRuntime(harness.dependencies);
  assertPrepared(preparation);

  failureMode = "getters";
  assert.equal(preparation.runtime.runSupabase("status").status, 0);
  assert.deepEqual(reads, { error: 1, signal: 1, status: 1, stdout: 1 });

  failureMode = "command-failure";
  const failedStatus = preparation.runtime.runSupabase("status");
  assert.equal(failedStatus.status, 1);
  assert.equal(failedStatus.stdout, null);
  const failedDiff = preparation.runtime.runSupabase("diff");
  assert.equal(failedDiff.status, 1);
  assert.equal(failedDiff.stdout, null);

  failureMode = "signal";
  const interrupted = preparation.runtime.runSupabase("status");
  assert.equal(interrupted.signal, "SIGTERM");
  assert.equal(interrupted.status, null);
  assert.equal(interrupted.stdout, null);
  const interruptedDiff = preparation.runtime.runSupabase("diff");
  assert.equal(interruptedDiff.signal, "SIGTERM");
  assert.equal(interruptedDiff.status, null);
  assert.equal(interruptedDiff.stdout, null);

  failureMode = "bad-signal";
  const invalidSignal = preparation.runtime.runSupabase("status");
  assert.equal(
    invalidSignal.error?.message,
    "The local process could not be started.",
  );
  assert.equal(invalidSignal.stdout, null);

  failureMode = "throw";
  const thrown = preparation.runtime.runSupabase("start");
  assert.equal(thrown.status, null);
  assert.equal(
    thrown.error?.message,
    "The local process could not be started.",
  );
  assert.doesNotMatch(thrown.error?.message ?? "", /sensitive/u);

  failureMode = "return";
  const returned = preparation.runtime.runSupabase("diff");
  assert.deepEqual(Object.keys(returned).sort(), [
    "error",
    "signal",
    "status",
    "stdout",
  ]);
  assert.equal(
    returned.error?.message,
    "The local process could not be started.",
  );
  assert.equal(returned.stdout, null);
  assert.equal(preparation.runtime.dispose(), true);
});

test("cleans a supplied home when reading its directory fails", (t) => {
  const underlyingHome = createIsolatedSupabaseHome();
  const directory = underlyingHome.directory;
  t.after(() => underlyingHome.dispose());
  const harness = createHarness(t, {
    home: Object.freeze({
      get directory(): string {
        throw new Error("sensitive directory failure");
      },
      dispose: underlyingHome.dispose,
    }),
  });
  assert.deepEqual(prepareLocalSupabaseRuntime(harness.dependencies), {
    failure: "home",
  });
  assert.equal(existsSync(directory), false);
});

test("requires an exact true result from temporary-home cleanup", async (t) => {
  for (const [index, cleanupResult] of ([false, {}] as const).entries()) {
    await t.test(`invalid cleanup result ${index}`, (nested) => {
      const underlyingHome = createIsolatedSupabaseHome();
      nested.after(() => underlyingHome.dispose());
      const harness = createHarness(nested, {
        environmentError: new Error("sensitive environment failure"),
        home: Object.freeze({
          directory: underlyingHome.directory,
          dispose: () => cleanupResult as boolean,
        }),
      });
      assert.deepEqual(prepareLocalSupabaseRuntime(harness.dependencies), {
        failure: "home",
      });
      assert.equal(existsSync(underlyingHome.directory), true);
      assert.equal(underlyingHome.dispose(), true);
    });
  }
});
