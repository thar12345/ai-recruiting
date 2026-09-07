import {
  spawnSync,
  type SpawnSyncOptionsWithStringEncoding,
} from "node:child_process";
import { constants as operatingSystemConstants, platform } from "node:os";
import path from "node:path";

import {
  hostCanBeProbed,
  prepareLocalDocker,
  type LocalDockerPreflightDependencies,
  type LocalDockerSpawnResult,
} from "./local-docker.js";
import {
  createLocalDockerContainerLifecycle,
  type PreparedLocalDockerContainerLifecycle,
} from "./local-docker-container-lifecycle.js";
import {
  createLocalDockerNetworkLifecycle,
  type PreparedLocalDockerNetworkLifecycle,
} from "./local-docker-network.js";
import {
  localSupabaseEnvironment,
  resolveSupabaseCliBinary,
} from "./supabase-cli.js";
import {
  createIsolatedSupabaseHome,
  isolatedSupabaseHomeIsFresh,
  localSupabaseIdentity,
  resolveLocalSupabaseIdentity,
  type IsolatedSupabaseHome,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";

export const localSupabaseApiPort = 54_321;
export const localSupabaseDatabasePort = 54_322;
export const localSupabaseShadowDatabasePort = 54_320;
export const localSupabaseSmtpPort = 54_324;
export const localSupabaseStudioPort = 54_323;

const statusMaxBufferBytes = 64 * 1_024;
const schemaDiffMaxBufferBytes = 16 * 1_024 * 1_024;
const operationTimeoutMilliseconds: Readonly<
  Record<LocalSupabaseOperation, number>
> = {
  diff: 10 * 60 * 1_000,
  reset: 10 * 60 * 1_000,
  start: 30 * 60 * 1_000,
  status: 30_000,
  stop: 2 * 60 * 1_000,
  test: 10 * 60 * 1_000,
};
const fixedSpawnFailureMessage = "The local process could not be started.";
const knownProcessSignals = new Set(
  Object.keys(operatingSystemConstants.signals),
);

export type LocalSupabaseOperation =
  "diff" | "reset" | "start" | "status" | "stop" | "test";

const localSupabaseOperations = new Set<LocalSupabaseOperation>([
  "diff",
  "reset",
  "start",
  "status",
  "stop",
  "test",
]);

export interface LocalSupabaseCommandOptions {
  readonly timeout?: number;
}

export type LocalSupabaseSpawnResult = LocalDockerSpawnResult;

export type LocalSupabaseSpawn = (
  command: string,
  arguments_: readonly string[],
  options: SpawnSyncOptionsWithStringEncoding,
) => LocalSupabaseSpawnResult;

export interface LocalSupabaseRuntimeDependencies {
  readonly createSupabaseHome: () => IsolatedSupabaseHome;
  readonly dockerEndpointPlatform: NodeJS.Platform;
  readonly hostProbeSupported: (endpoint: string) => boolean;
  readonly spawn: LocalSupabaseSpawn;
  readonly supabaseEnvironment: (
    identity: LocalSupabaseIdentity,
    homeDirectory: string,
  ) => NodeJS.ProcessEnv;
  readonly supabaseExecutable: () => string;
}

export type LocalSupabaseRuntimeFailure =
  "docker" | "environment" | "executable" | "home" | "identity";

export interface PreparedLocalDockerRuntime
  extends
    PreparedLocalDockerNetworkLifecycle,
    PreparedLocalDockerContainerLifecycle {}

export interface PreparedLocalSupabaseRuntime {
  readonly desktop: boolean;
  readonly dispose: () => boolean;
  readonly docker: PreparedLocalDockerRuntime;
  readonly identity: LocalSupabaseIdentity;
  readonly runSupabase: (
    operation: LocalSupabaseOperation,
    options?: LocalSupabaseCommandOptions,
  ) => LocalSupabaseSpawnResult;
}

export type LocalSupabaseRuntimePreparation =
  | { readonly failure: LocalSupabaseRuntimeFailure }
  | { readonly runtime: PreparedLocalSupabaseRuntime };

function fixedSpawnFailure(): LocalSupabaseSpawnResult {
  return {
    error: new Error(fixedSpawnFailureMessage),
    signal: null,
    status: null,
    stdout: null,
  };
}

function operationArguments(
  identity: LocalSupabaseIdentity,
  operation: LocalSupabaseOperation,
): readonly string[] {
  const command = (() => {
    switch (operation) {
      case "diff":
        return [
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
        ];
      case "start":
        return ["start"];
      case "stop":
        return ["stop", "--project-id", identity.projectId];
      case "status":
        return ["status", "--output", "json"];
      case "reset":
        return ["db", "reset", "--local"];
      case "test":
        return ["test", "db", "--local"];
    }
  })();
  return [
    "--workdir",
    identity.workdir,
    "--network-id",
    identity.networkId,
    ...command,
  ];
}

function operationOptions(
  operation: LocalSupabaseOperation,
  timeout: number | undefined,
): SpawnSyncOptionsWithStringEncoding | null {
  if (
    timeout !== undefined &&
    (!Number.isSafeInteger(timeout) ||
      timeout < 1 ||
      timeout > operationTimeoutMilliseconds[operation])
  ) {
    return null;
  }

  const base: SpawnSyncOptionsWithStringEncoding = {
    encoding: "utf8",
    killSignal: "SIGKILL",
    timeout: timeout ?? operationTimeoutMilliseconds[operation],
  };
  switch (operation) {
    case "diff":
      return {
        ...base,
        maxBuffer: schemaDiffMaxBufferBytes,
        stdio: ["ignore", "pipe", "ignore"],
      };
    case "start":
      return { ...base, stdio: ["ignore", "ignore", "ignore"] };
    case "status":
      return {
        ...base,
        maxBuffer: statusMaxBufferBytes,
        stdio: ["ignore", "pipe", "ignore"],
      };
    case "stop":
      return { ...base, stdio: ["ignore", "ignore", "ignore"] };
    case "reset":
    case "test":
      return { ...base, stdio: ["inherit", "inherit", "inherit"] };
  }
}

function identityMatchesResolved(value: LocalSupabaseIdentity): boolean {
  try {
    const resolved = resolveLocalSupabaseIdentity(value.workdir);
    return (
      value.workdir === resolved.workdir &&
      value.projectId === resolved.projectId &&
      value.networkId === resolved.networkId
    );
  } catch {
    return false;
  }
}

function ownedEnvironmentValues(
  identity: LocalSupabaseIdentity,
  homeDirectory: string,
): Readonly<Record<string, string>> {
  return {
    SUPABASE_API_PORT: String(localSupabaseApiPort),
    SUPABASE_DB_PORT: String(localSupabaseDatabasePort),
    SUPABASE_DB_SHADOW_PORT: String(localSupabaseShadowDatabasePort),
    SUPABASE_HOME: homeDirectory,
    SUPABASE_LOCAL_SMTP_PORT: String(localSupabaseSmtpPort),
    SUPABASE_NO_KEYRING: "1",
    SUPABASE_NO_UPDATE_NOTIFIER: "1",
    SUPABASE_PROJECT_ID: identity.projectId,
    SUPABASE_STUDIO_PORT: String(localSupabaseStudioPort),
    SUPABASE_TELEMETRY_DISABLED: "1",
  };
}

function environmentMatchesIdentity(
  environment: NodeJS.ProcessEnv,
  identity: LocalSupabaseIdentity,
  homeDirectory: string,
): boolean {
  const expected = ownedEnvironmentValues(identity, homeDirectory);
  for (const [name, value] of Object.entries(expected)) {
    if (environment[name] !== value) return false;
  }
  for (const name of Object.keys(environment)) {
    const value = environment[name];
    const normalizedName = name.toUpperCase();
    if (
      name.length === 0 ||
      name.includes("=") ||
      name.includes("\0") ||
      typeof value !== "string" ||
      value.includes("\0") ||
      normalizedName.startsWith("DOCKER_") ||
      normalizedName.startsWith("GIT_") ||
      (normalizedName.startsWith("SUPABASE_") &&
        (name !== normalizedName || !(name in expected)))
    ) {
      return false;
    }
  }
  return true;
}

function normalizedSpawnResult(
  result: LocalSupabaseSpawnResult,
  captureSuccessfulOutput: boolean,
): LocalSupabaseSpawnResult {
  const error = result.error;
  const signal = result.signal;
  const status = result.status;
  const stdout = result.stdout;
  const completed =
    signal === null && Number.isSafeInteger(status) && (status ?? -1) >= 0;
  const interrupted =
    typeof signal === "string" &&
    knownProcessSignals.has(signal) &&
    status === null;
  if (
    error !== undefined ||
    (!completed && !interrupted) ||
    (stdout !== null && typeof stdout !== "string")
  ) {
    return fixedSpawnFailure();
  }
  if (interrupted) return { signal, status: null, stdout: null };
  return {
    signal: null,
    status,
    stdout: captureSuccessfulOutput && status === 0 ? stdout : null,
  };
}

function protectedSpawn(
  spawn: LocalSupabaseSpawn,
  identity: LocalSupabaseIdentity,
  environment: NodeJS.ProcessEnv,
  isActive: () => boolean,
  captureSuccessfulOutput: boolean,
): LocalSupabaseSpawn {
  return (command, arguments_, options) => {
    if (!isActive()) return fixedSpawnFailure();
    try {
      const result = spawn(command, arguments_, {
        ...options,
        cwd: identity.workdir,
        env: { ...environment },
        shell: false,
      });
      return normalizedSpawnResult(result, captureSuccessfulOutput);
    } catch {
      return fixedSpawnFailure();
    }
  };
}

function disposeHome(home: IsolatedSupabaseHome): boolean {
  try {
    return home.dispose() === true;
  } catch {
    return false;
  }
}

function ownedHome(
  createSupabaseHome: () => IsolatedSupabaseHome,
): IsolatedSupabaseHome {
  const supplied = createSupabaseHome();
  const dispose = supplied.dispose;
  if (typeof dispose !== "function") throw new Error("invalid home");

  let directory: string;
  try {
    directory = supplied.directory;
    if (typeof directory !== "string") throw new Error("invalid directory");
  } catch {
    try {
      dispose.call(supplied);
    } catch {
      // The preparation result remains a fixed home failure.
    }
    throw new Error("invalid home");
  }
  return Object.freeze({
    directory,
    dispose: () => dispose.call(supplied),
  });
}

export function prepareLocalSupabaseRuntime(
  dependencies: LocalSupabaseRuntimeDependencies,
  identity: LocalSupabaseIdentity = localSupabaseIdentity,
): LocalSupabaseRuntimePreparation {
  let ownedIdentity: LocalSupabaseIdentity;
  try {
    ownedIdentity = Object.freeze({
      networkId: identity.networkId,
      projectId: identity.projectId,
      workdir: identity.workdir,
    });
  } catch {
    return { failure: "identity" };
  }
  if (!identityMatchesResolved(ownedIdentity)) return { failure: "identity" };

  let executable: string;
  try {
    executable = dependencies.supabaseExecutable();
  } catch {
    return { failure: "executable" };
  }
  if (
    typeof executable !== "string" ||
    !path.isAbsolute(executable) ||
    path.resolve(executable) !== executable
  ) {
    return { failure: "executable" };
  }

  let dockerEndpointPlatform: NodeJS.Platform;
  let hostProbeSupported: (endpoint: string) => boolean;
  let spawn: LocalSupabaseSpawn;
  try {
    dockerEndpointPlatform = dependencies.dockerEndpointPlatform;
    hostProbeSupported = dependencies.hostProbeSupported;
    spawn = dependencies.spawn;
    if (typeof hostProbeSupported !== "function" || typeof spawn !== "function")
      throw new Error("invalid probe");
  } catch {
    return { failure: "docker" };
  }

  let createSupabaseHome: () => IsolatedSupabaseHome;
  try {
    createSupabaseHome = dependencies.createSupabaseHome;
    if (typeof createSupabaseHome !== "function")
      throw new Error("invalid home");
  } catch {
    return { failure: "home" };
  }

  let supabaseEnvironment: LocalSupabaseRuntimeDependencies["supabaseEnvironment"];
  try {
    supabaseEnvironment = dependencies.supabaseEnvironment;
    if (typeof supabaseEnvironment !== "function") {
      throw new Error("invalid environment");
    }
  } catch {
    return { failure: "environment" };
  }

  let home: IsolatedSupabaseHome;
  try {
    home = ownedHome(createSupabaseHome);
  } catch {
    return { failure: "home" };
  }
  const fail = (
    failure: Exclude<LocalSupabaseRuntimeFailure, "identity" | "executable">,
  ): LocalSupabaseRuntimePreparation =>
    disposeHome(home) ? { failure } : { failure: "home" };

  if (!isolatedSupabaseHomeIsFresh(home.directory)) return fail("home");

  let baseEnvironment: NodeJS.ProcessEnv;
  try {
    baseEnvironment = Object.freeze({
      ...supabaseEnvironment(ownedIdentity, home.directory),
    });
  } catch {
    return fail("environment");
  }
  if (
    !identityMatchesResolved(ownedIdentity) ||
    !environmentMatchesIdentity(
      baseEnvironment,
      ownedIdentity,
      home.directory,
    ) ||
    !isolatedSupabaseHomeIsFresh(home.directory)
  ) {
    return fail("environment");
  }

  let active = true;
  const hostProbeReceiver = Object.freeze(Object.create(null) as object);
  const dockerDependencies: LocalDockerPreflightDependencies = Object.freeze({
    endpointPlatform: dockerEndpointPlatform,
    hostProbeSupported: (endpoint: string) =>
      Reflect.apply(hostProbeSupported, hostProbeReceiver, [endpoint]),
    spawn: (
      endpoint: string | undefined,
      arguments_: readonly string[],
      options: SpawnSyncOptionsWithStringEncoding,
    ) => {
      const environment =
        endpoint === undefined
          ? baseEnvironment
          : Object.freeze({ ...baseEnvironment, DOCKER_HOST: endpoint });
      return protectedSpawn(
        spawn,
        ownedIdentity,
        environment,
        () => active,
        true,
      )("docker", arguments_, options);
    },
  });
  const dockerPreparation = prepareLocalDocker(dockerDependencies);
  if (
    !("docker" in dockerPreparation) ||
    !isolatedSupabaseHomeIsFresh(home.directory) ||
    !identityMatchesResolved(ownedIdentity)
  ) {
    active = false;
    return fail("docker");
  }

  const environment = Object.freeze({
    ...baseEnvironment,
    DOCKER_HOST: dockerPreparation.docker.endpoint,
  });
  const capturedSpawn = protectedSpawn(
    spawn,
    ownedIdentity,
    environment,
    () => active,
    true,
  );
  const quietSpawn = protectedSpawn(
    spawn,
    ownedIdentity,
    environment,
    () => active,
    false,
  );
  const schemaDiffSpawn = protectedSpawn(
    spawn,
    ownedIdentity,
    Object.freeze({
      ...environment,
      SUPABASE_USE_PG_DELTA_NEXT: "1",
    }),
    () => active,
    true,
  );
  let docker: PreparedLocalDockerRuntime;
  try {
    const network = createLocalDockerNetworkLifecycle(ownedIdentity, {
      captured: (arguments_, options) =>
        capturedSpawn("docker", arguments_, options),
      quiet: (arguments_, options) => quietSpawn("docker", arguments_, options),
    });
    const containers = createLocalDockerContainerLifecycle(ownedIdentity, {
      captured: (arguments_, options) =>
        capturedSpawn("docker", arguments_, options),
      quiet: (arguments_, options) => quietSpawn("docker", arguments_, options),
    });
    docker = Object.freeze({
      createNetwork: network.createNetwork,
      inspectNetwork: network.inspectNetwork,
      inspectProjectContainers: containers.inspectProjectContainers,
      removeNetwork: network.removeNetwork,
      removeProjectContainers: containers.removeProjectContainers,
    });
  } catch {
    active = false;
    return fail("docker");
  }
  const dispose = () => {
    active = false;
    return disposeHome(home);
  };
  const runtime: PreparedLocalSupabaseRuntime = Object.freeze({
    desktop: dockerPreparation.docker.desktop,
    dispose,
    docker,
    identity: ownedIdentity,
    runSupabase: (
      operation: LocalSupabaseOperation,
      options: LocalSupabaseCommandOptions = {},
    ) => {
      let spawnOptions: SpawnSyncOptionsWithStringEncoding | null;
      try {
        if (!localSupabaseOperations.has(operation)) return fixedSpawnFailure();
        const timeout = options.timeout;
        spawnOptions = operationOptions(operation, timeout);
      } catch {
        return fixedSpawnFailure();
      }
      return spawnOptions === null
        ? fixedSpawnFailure()
        : (operation === "status"
            ? capturedSpawn
            : operation === "diff"
              ? schemaDiffSpawn
              : quietSpawn)(
            executable,
            operationArguments(ownedIdentity, operation),
            spawnOptions,
          );
    },
  });
  return Object.freeze({ runtime });
}

export const systemLocalSupabaseRuntimeDependencies: LocalSupabaseRuntimeDependencies =
  {
    createSupabaseHome: createIsolatedSupabaseHome,
    dockerEndpointPlatform: platform(),
    hostProbeSupported: hostCanBeProbed,
    spawn: (command, arguments_, options) =>
      spawnSync(command, arguments_, options),
    supabaseEnvironment: (identity, homeDirectory) =>
      localSupabaseEnvironment({
        apiPort: localSupabaseApiPort,
        databasePort: localSupabaseDatabasePort,
        homeDirectory,
        projectId: identity.projectId,
        shadowPort: localSupabaseShadowDatabasePort,
        smtpPort: localSupabaseSmtpPort,
        studioPort: localSupabaseStudioPort,
      }),
    supabaseExecutable: resolveSupabaseCliBinary,
  };
