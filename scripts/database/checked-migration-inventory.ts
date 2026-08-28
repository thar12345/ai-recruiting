import {
  spawnSync,
  type SpawnSyncOptions,
  type SpawnSyncReturns,
} from "node:child_process";
import path from "node:path";

import {
  freezeLocalSupabaseAsyncResult,
  isLocalSupabaseNativePromise,
  isLocalSupabaseProxy,
  observeLocalSupabaseAsyncValue,
  sinkRejectedLocalSupabasePromise,
} from "./local-supabase-async-boundary.js";
import { localSupabaseEnvironment } from "./supabase-cli.js";
import {
  localSupabaseIdentity,
  resolveLocalSupabaseIdentity,
} from "./supabase-identity.js";
import {
  maximumMigrationInventoryFiles,
  readMigrationInventory,
  type MigrationFile,
  type MigrationInventoryDependencies,
} from "./migration-contract.js";

const failureMessage =
  "The checked local Supabase migration inventory is unavailable.";
const gitTimeoutMilliseconds = 10_000;
const maximumRootProofBytes = 64;
const migrationsRelativeDirectory = "supabase/migrations" as const;
const repositoryRoot = localSupabaseIdentity.workdir;
const migrationsDirectory = path.join(
  repositoryRoot,
  migrationsRelativeDirectory,
);
const nativeArrayConstructor = Array;
const nativeArrayIsArray = Array.isArray;
const nativeNumberIsSafeInteger = Number.isSafeInteger;
const nativeObjectCreate = Object.create;
const nativeObjectFreeze = Object.freeze;
const nativeObjectGetOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
const nativeObjectGetPrototypeOf = Object.getPrototypeOf;
const nativeObjectHasOwn = Object.hasOwn;
const nativeReflectApply = Reflect.apply;
const nativeReflectOwnKeys = Reflect.ownKeys;
const nativeStringConstructor = String;
const nativeStringIncludes = String.prototype.includes;
const nativeStringStartsWith = String.prototype.startsWith;
const nativeStringToUpperCase = String.prototype.toUpperCase;
const inertReceiver = nativeObjectFreeze(nativeObjectCreate(null) as object);

interface GitCheckResult {
  readonly signal: null;
  readonly status: 0 | 1;
  readonly stdout?: string | null;
}

export interface CheckedMigrationInventoryGitRunner {
  readonly run: (
    command: string,
    arguments_: readonly string[],
    options: SpawnSyncOptions,
  ) => unknown;
}

type OwnData =
  | { readonly state: "missing" | "unavailable" }
  | { readonly state: "value"; readonly value: unknown };

export class CheckedMigrationInventoryError extends Error {
  constructor() {
    super(failureMessage);
    this.name = "CheckedMigrationInventoryError";
  }
}

function sink(caught: unknown): void {
  try {
    sinkRejectedLocalSupabasePromise(caught);
  } catch {
    // Failure containment must not expose a second local value.
  }
}

function failure(caught?: unknown): CheckedMigrationInventoryError {
  sink(caught);
  return new CheckedMigrationInventoryError();
}

function ownData(value: object, property: PropertyKey): OwnData {
  if (isLocalSupabaseProxy(value)) return { state: "unavailable" };
  try {
    const descriptor = nativeReflectApply(
      nativeObjectGetOwnPropertyDescriptor,
      Object,
      [value, property],
    );
    if (descriptor === undefined) return { state: "missing" };
    if (
      nativeReflectApply(nativeObjectHasOwn, Object, [descriptor, "value"]) !==
      true
    ) {
      return { state: "unavailable" };
    }
    sink(descriptor.value);
    return { state: "value", value: descriptor.value };
  } catch (caught) {
    sink(caught);
    return { state: "unavailable" };
  }
}

function isRecord(value: unknown): value is object {
  try {
    sink(value);
    return (
      typeof value === "object" &&
      value !== null &&
      !nativeArrayIsArray(value) &&
      !isLocalSupabaseNativePromise(value) &&
      !isLocalSupabaseProxy(value)
    );
  } catch (caught) {
    sink(caught);
    return false;
  }
}

function captureRunner(
  value: CheckedMigrationInventoryGitRunner,
): CheckedMigrationInventoryGitRunner | null {
  if (!isRecord(value)) return null;
  const suppliedRun = ownData(value, "run");
  const run = suppliedRun.state === "value" ? suppliedRun.value : undefined;
  if (typeof run !== "function" || isLocalSupabaseProxy(run)) return null;
  return nativeObjectFreeze({
    run: (
      command: string,
      arguments_: readonly string[],
      options: SpawnSyncOptions,
    ): unknown =>
      nativeReflectApply(run, inertReceiver, [command, arguments_, options]),
  });
}

function identityIsCurrent(): boolean {
  try {
    const resolved = resolveLocalSupabaseIdentity(repositoryRoot);
    return (
      resolved.networkId === localSupabaseIdentity.networkId &&
      resolved.projectId === localSupabaseIdentity.projectId &&
      resolved.workdir === repositoryRoot
    );
  } catch {
    return false;
  }
}

function sanitizedEnvironment(): NodeJS.ProcessEnv | null {
  let supplied: unknown;
  try {
    supplied = localSupabaseEnvironment();
    sink(supplied);
  } catch (caught) {
    sink(caught);
    return null;
  }
  if (!isRecord(supplied)) return null;

  let keys: readonly (string | symbol)[];
  try {
    keys = nativeReflectApply(nativeReflectOwnKeys, Reflect, [supplied]);
  } catch (caught) {
    sink(caught);
    return null;
  }

  const environment = nativeObjectCreate(null) as NodeJS.ProcessEnv;
  if (
    nativeObjectGetPrototypeOf(environment) !== null ||
    nativeReflectApply(nativeReflectOwnKeys, Reflect, [environment]).length !==
      0
  ) {
    return null;
  }
  for (const key of keys) {
    if (
      typeof key !== "string" ||
      key.length === 0 ||
      nativeReflectApply(nativeStringIncludes, key, ["\0"]) ||
      nativeReflectApply(nativeStringIncludes, key, ["="])
    ) {
      return null;
    }
    const captured = ownData(supplied, key);
    if (captured.state !== "value") return null;
    const value = captured.value;
    if (
      value !== undefined &&
      (typeof value !== "string" ||
        nativeReflectApply(nativeStringIncludes, value, ["\0"]))
    ) {
      return null;
    }
    const normalizedKey = nativeReflectApply(nativeStringToUpperCase, key, []);
    if (nativeReflectApply(nativeStringStartsWith, normalizedKey, ["GIT_"])) {
      continue;
    }
    if (value !== undefined) environment[key] = value;
  }
  environment.GIT_OPTIONAL_LOCKS = "0";
  environment.GIT_TERMINAL_PROMPT = "0";
  const finalKeys = nativeReflectApply(nativeReflectOwnKeys, Reflect, [
    environment,
  ]);
  for (const key of finalKeys) {
    if (typeof key !== "string") return null;
    const normalizedKey = nativeReflectApply(nativeStringToUpperCase, key, []);
    if (
      nativeReflectApply(nativeStringStartsWith, normalizedKey, ["GIT_"]) &&
      key !== "GIT_OPTIONAL_LOCKS" &&
      key !== "GIT_TERMINAL_PROMPT"
    ) {
      return null;
    }
  }
  if (
    environment.GIT_OPTIONAL_LOCKS !== "0" ||
    environment.GIT_TERMINAL_PROMPT !== "0"
  ) {
    return null;
  }
  return nativeObjectFreeze(environment);
}

function capturedGitResult(value: unknown): GitCheckResult | null {
  if (!isRecord(value)) return null;
  const error = ownData(value, "error");
  const signal = ownData(value, "signal");
  const status = ownData(value, "status");
  const stdout = ownData(value, "stdout");
  const capturedStatus = status.state === "value" ? status.value : undefined;
  const capturedStdout = stdout.state === "value" ? stdout.value : undefined;
  const errorIsAbsent =
    error.state === "missing" ||
    (error.state === "value" && error.value === undefined);
  if (
    !errorIsAbsent ||
    signal.state !== "value" ||
    signal.value !== null ||
    (capturedStatus !== 0 && capturedStatus !== 1) ||
    (stdout.state === "value" &&
      stdout.value !== null &&
      typeof stdout.value !== "string") ||
    stdout.state === "unavailable"
  ) {
    return null;
  }
  return nativeObjectFreeze({
    signal: null,
    status: capturedStatus,
    ...(stdout.state === "value"
      ? { stdout: capturedStdout as string | null }
      : {}),
  });
}

function runGit(
  runner: CheckedMigrationInventoryGitRunner,
  environment: NodeJS.ProcessEnv,
  arguments_: readonly string[],
  options: Readonly<Pick<SpawnSyncOptions, "maxBuffer" | "stdio">>,
): GitCheckResult | null {
  if (!identityIsCurrent()) return null;
  let supplied: unknown;
  try {
    supplied = runner.run("git", arguments_, {
      cwd: repositoryRoot,
      env: environment,
      killSignal: "SIGKILL",
      shell: false,
      stdio: options.stdio,
      timeout: gitTimeoutMilliseconds,
      windowsHide: true,
      ...(options.maxBuffer === undefined
        ? {}
        : { encoding: "utf8", maxBuffer: options.maxBuffer }),
    });
    sink(supplied);
  } catch (caught) {
    sink(caught);
    return null;
  }
  const result = capturedGitResult(supplied);
  return result !== null && identityIsCurrent() ? result : null;
}

function rootIsExact(
  runner: CheckedMigrationInventoryGitRunner,
  environment: NodeJS.ProcessEnv,
): boolean {
  const result = runGit(
    runner,
    environment,
    [
      "--no-optional-locks",
      "rev-parse",
      "--is-inside-work-tree",
      "--show-prefix",
    ],
    { maxBuffer: maximumRootProofBytes, stdio: ["ignore", "pipe", "ignore"] },
  );
  return (
    result?.status === 0 &&
    typeof result.stdout === "string" &&
    (result.stdout === "true\n\n" || result.stdout === "true\r\n\r\n")
  );
}

function gitStatus(
  runner: CheckedMigrationInventoryGitRunner,
  environment: NodeJS.ProcessEnv,
  repositoryRelativePath: string,
  operation: "ignored" | "tracked",
): 0 | 1 | null {
  const arguments_ =
    operation === "tracked"
      ? [
          "--no-optional-locks",
          "ls-files",
          "--error-unmatch",
          "--",
          repositoryRelativePath,
        ]
      : [
          "--no-optional-locks",
          "check-ignore",
          "--quiet",
          "--no-index",
          "--",
          repositoryRelativePath,
        ];
  const result = runGit(runner, environment, arguments_, { stdio: "ignore" });
  return result?.status ?? null;
}

function createGitPredicates(
  runner: CheckedMigrationInventoryGitRunner,
  environment: NodeJS.ProcessEnv,
): {
  readonly dependencies: MigrationInventoryDependencies;
  readonly valid: () => boolean;
} {
  let valid = true;
  const status = (
    repositoryRelativePath: string,
    operation: "ignored" | "tracked",
  ): 0 | 1 | null => {
    if (!valid) return null;
    const result = gitStatus(
      runner,
      environment,
      repositoryRelativePath,
      operation,
    );
    if (result === null) valid = false;
    return result;
  };
  return nativeObjectFreeze({
    dependencies: nativeObjectFreeze({
      isIgnored: (repositoryRelativePath: string): boolean =>
        status(repositoryRelativePath, "ignored") !== 1,
      isTracked: (repositoryRelativePath: string): boolean =>
        status(repositoryRelativePath, "tracked") === 0,
    }),
    valid: (): boolean => valid,
  });
}

function shieldInventory(value: unknown): readonly MigrationFile[] | null {
  try {
    sink(value);
    if (isLocalSupabaseProxy(value) || !nativeArrayIsArray(value)) return null;
    const length = ownData(value, "length");
    if (
      length.state !== "value" ||
      typeof length.value !== "number" ||
      !nativeNumberIsSafeInteger(length.value) ||
      length.value < 1 ||
      length.value > maximumMigrationInventoryFiles
    ) {
      return null;
    }

    const inventory = new nativeArrayConstructor<MigrationFile>(length.value);
    for (let index = 0; index < length.value; index += 1) {
      const entry = ownData(value, nativeStringConstructor(index));
      if (entry.state !== "value") return null;
      inventory[index] = entry.value as MigrationFile;
    }
    return freezeLocalSupabaseAsyncResult(inventory);
  } catch (caught) {
    sink(caught);
    return null;
  }
}

const systemRunner = nativeObjectFreeze({
  run: (
    command: string,
    arguments_: readonly string[],
    options: SpawnSyncOptions,
  ): SpawnSyncReturns<string> =>
    spawnSync(command, arguments_, options) as SpawnSyncReturns<string>,
} satisfies CheckedMigrationInventoryGitRunner);

/**
 * Read the exact worktree's checked Supabase migration files after proving
 * the command root and every regular entry's tracked, non-ignored Git state.
 * This adapter is read-only and knows nothing about PostgreSQL or lifecycle.
 */
export async function readCheckedMigrationInventory(
  suppliedRunner: CheckedMigrationInventoryGitRunner = systemRunner,
): Promise<readonly MigrationFile[]> {
  const runner = captureRunner(suppliedRunner);
  const environment = sanitizedEnvironment();
  if (
    runner === null ||
    environment === null ||
    !identityIsCurrent() ||
    !rootIsExact(runner, environment)
  ) {
    throw failure();
  }

  const predicates = createGitPredicates(runner, environment);
  let suppliedInventory: unknown;
  try {
    suppliedInventory = readMigrationInventory(
      repositoryRoot,
      migrationsDirectory,
      predicates.dependencies,
    );
    sink(suppliedInventory);
  } catch (caught) {
    throw failure(caught);
  }
  const observation = await observeLocalSupabaseAsyncValue(suppliedInventory);
  if (observation.state !== "fulfilled") {
    if (observation.state === "rejected") sink(observation.reason);
    throw failure();
  }

  const inventory = shieldInventory(observation.value);
  if (inventory === null || !predicates.valid() || !identityIsCurrent()) {
    throw failure();
  }
  return inventory;
}
