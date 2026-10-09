import { pathToFileURL } from "node:url";

import {
  isLocalSupabaseProxy,
  observeLocalSupabaseAsyncValue,
  sinkRejectedLocalSupabasePromise,
} from "./local-supabase-async-boundary.js";
import {
  resetLocalSupabase,
  type LocalSupabaseResetFailure,
} from "./local-supabase-reset.js";
import {
  startLocalSupabase,
  type LocalSupabaseStartFailure,
} from "./local-supabase-start.js";
import {
  statusLocalSupabase,
  type LocalSupabaseStatusFailure,
} from "./local-supabase-status.js";
import {
  stopLocalSupabase,
  type LocalSupabaseStopFailure,
} from "./local-supabase-stop.js";
import {
  testLocalSupabaseDatabase,
  type LocalSupabaseTestFailure,
} from "./local-supabase-test.js";
import {
  hasOwnLocalSupabaseProperty,
  isLocalSupabaseRecordShape,
} from "./local-supabase-transaction.js";
import {
  localSupabaseApiPort,
  localSupabaseDatabasePort,
  localSupabaseSmtpPort,
  localSupabaseStudioPort,
} from "./supabase-runtime.js";

export type LocalSupabaseLifecycleCliCommand =
  "reset" | "start" | "status" | "stop" | "test";

type LocalSupabaseLifecycleCliFailure =
  | LocalSupabaseResetFailure
  | LocalSupabaseStartFailure
  | LocalSupabaseStatusFailure
  | LocalSupabaseStopFailure
  | LocalSupabaseTestFailure;

type LocalSupabaseLifecycleCliState = "absent" | "passed" | "ready" | "unsafe";

interface LocalSupabaseLifecycleCliDependencies {
  readonly reset: () => unknown;
  readonly start: () => unknown;
  readonly status: () => unknown;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
  readonly stop: () => unknown;
  readonly test: () => unknown;
}

type CapturedDependencies = LocalSupabaseLifecycleCliDependencies;

type CapturedResult =
  | { readonly failure: LocalSupabaseLifecycleCliFailure }
  | { readonly state: LocalSupabaseLifecycleCliState };

const lifecycleCommands = new Set<LocalSupabaseLifecycleCliCommand>([
  "reset",
  "start",
  "status",
  "stop",
  "test",
]);
const sharedLifecycleFailures = [
  "busy",
  "cleanup",
  "docker",
  "environment",
  "executable",
  "home",
  "identity",
  "lock",
  "probe",
  "session",
  "topology",
] as const;
const lifecycleFailures: Readonly<
  Record<
    LocalSupabaseLifecycleCliCommand,
    ReadonlySet<LocalSupabaseLifecycleCliFailure>
  >
> = Object.freeze({
  reset: new Set<LocalSupabaseLifecycleCliFailure>([
    ...sharedLifecycleFailures,
    "reset",
  ]),
  start: new Set<LocalSupabaseLifecycleCliFailure>([
    ...sharedLifecycleFailures,
    "network",
    "start",
  ]),
  status: new Set<LocalSupabaseLifecycleCliFailure>(sharedLifecycleFailures),
  stop: new Set<LocalSupabaseLifecycleCliFailure>(sharedLifecycleFailures),
  test: new Set<LocalSupabaseLifecycleCliFailure>([
    ...sharedLifecycleFailures,
    "test",
  ]),
});
const lifecycleStates = new Set<LocalSupabaseLifecycleCliState>([
  "absent",
  "passed",
  "ready",
  "unsafe",
]);
const expectedDependencyKeys = [
  "reset",
  "start",
  "status",
  "stderr",
  "stdout",
  "stop",
  "test",
] as const;
const inertReceiver = Object.freeze(Object.create(null) as object);
const usageMessage = "Usage: local-supabase <reset|start|status|stop|test>.";
const unavailableMessage =
  "Unable to complete the local Supabase command safely.";
const startReadyMessage =
  "Local Supabase is ready on host-only ports; credentials are hidden.";
const resetCompleteMessage =
  "Local Supabase database reset completed; the verified stack is ready.";
const stoppedMessage = "Local Supabase is stopped.";
const stopCompleteMessage =
  "Local Supabase is stopped; Docker volumes were preserved.";
const testPassedMessage = "Local Supabase database tests passed.";
const unsafeMessage =
  "Local Supabase has an unsafe or unexpected Docker topology; run pnpm supabase:stop before continuing.";
const failureRemedies: Readonly<
  Partial<Record<LocalSupabaseLifecycleCliFailure, string>>
> = Object.freeze({
  network: [
    "Docker answered but refused to create this worktree's Docker network.",
    "Every worktree keeps its own supabase_network_provena-os-* network, and",
    'Docker reports "all predefined address pools have been fully subnetted"',
    "once enough of them are left behind, after which no Supabase stack can",
    "start anywhere on the machine. Run pnpm supabase:stop in the worktrees",
    "that are idle to release theirs. A network whose worktree no longer",
    "exists can then be removed by its exact name with docker network rm,",
    "once docker network inspect shows no containers attached to it.",
  ].join("\n"),
});

const genericFailureMessages: Readonly<
  Record<LocalSupabaseLifecycleCliCommand, string>
> = Object.freeze({
  reset: "Local Supabase database could not be reset safely.",
  start: "Local Supabase could not be made ready safely.",
  status: "Local Supabase status could not be verified safely.",
  stop: "Local Supabase could not be proven stopped safely.",
  test: "Local Supabase database tests could not be completed safely.",
});

const systemDependencies = Object.freeze({
  reset: () => resetLocalSupabase(),
  start: () => startLocalSupabase(),
  status: () => statusLocalSupabase(),
  stderr: (message: string) => console.error(message),
  stdout: (message: string) => console.log(message),
  stop: () => stopLocalSupabase(),
  test: () => testLocalSupabaseDatabase(),
} satisfies LocalSupabaseLifecycleCliDependencies);

function capturedDescriptor(
  descriptors: object,
  property: PropertyKey,
): PropertyDescriptor | null {
  const entry = Reflect.getOwnPropertyDescriptor(descriptors, property);
  const descriptor = entry?.value;
  return typeof descriptor === "object" && descriptor !== null
    ? (descriptor as PropertyDescriptor)
    : null;
}

function capturedDataValue(
  descriptors: object,
  property: PropertyKey,
): { readonly descriptor: PropertyDescriptor; readonly value: unknown } | null {
  const descriptor = capturedDescriptor(descriptors, property);
  if (descriptor === null) return null;
  const entry = Reflect.getOwnPropertyDescriptor(descriptor, "value");
  return entry === undefined
    ? null
    : Object.freeze({ descriptor, value: entry.value });
}

function captureOwnProperties(value: object): {
  readonly descriptors: object;
  readonly keys: readonly string[];
} | null {
  if (isLocalSupabaseProxy(value)) return null;
  try {
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const keys = Reflect.ownKeys(descriptors);
    for (const key of keys) {
      const descriptor = capturedDescriptor(descriptors, key);
      if (descriptor === null) continue;
      const entry = Reflect.getOwnPropertyDescriptor(descriptor, "value");
      if (entry !== undefined) sinkRejectedLocalSupabasePromise(entry.value);
    }
    if (
      !keys.every((key): key is string => typeof key === "string") ||
      !isLocalSupabaseRecordShape(value)
    ) {
      return null;
    }
    return Object.freeze({
      descriptors,
      keys: Object.freeze(keys.sort()),
    });
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

function keysMatch(actual: readonly string[], expected: readonly string[]) {
  return (
    actual.length === expected.length &&
    expected.every((key, index) => actual[index] === key)
  );
}

function immutableEnumerableDataProperty(
  value: { readonly descriptor: PropertyDescriptor } | null,
): boolean {
  return (
    value !== null &&
    value.descriptor.configurable === false &&
    value.descriptor.enumerable === true &&
    value.descriptor.writable === false
  );
}

function captureResult(
  command: LocalSupabaseLifecycleCliCommand,
  value: unknown,
): CapturedResult | null {
  if (typeof value !== "object" || value === null) return null;
  const own = captureOwnProperties(value);
  if (own === null || !Object.isFrozen(value)) return null;

  const then = capturedDataValue(own.descriptors, "then");
  if (
    then === null ||
    then.value !== undefined ||
    then.descriptor.configurable !== false ||
    then.descriptor.enumerable !== false ||
    then.descriptor.writable !== false
  ) {
    return null;
  }

  const failure = capturedDataValue(own.descriptors, "failure");
  if (
    keysMatch(own.keys, ["failure", "then"]) &&
    immutableEnumerableDataProperty(failure) &&
    typeof failure?.value === "string" &&
    lifecycleFailures[command].has(
      failure.value as LocalSupabaseLifecycleCliFailure,
    )
  ) {
    return Object.freeze({
      failure: failure.value as LocalSupabaseLifecycleCliFailure,
    });
  }

  const state = capturedDataValue(own.descriptors, "state");
  if (
    keysMatch(own.keys, ["state", "then"]) &&
    immutableEnumerableDataProperty(state) &&
    typeof state?.value === "string" &&
    lifecycleStates.has(state.value as LocalSupabaseLifecycleCliState)
  ) {
    return Object.freeze({
      state: state.value as LocalSupabaseLifecycleCliState,
    });
  }
  return null;
}

function captureDependencies(
  value: LocalSupabaseLifecycleCliDependencies,
): CapturedDependencies | null {
  if (isLocalSupabaseProxy(value)) return null;
  try {
    const own = captureOwnProperties(value);
    if (own === null || !keysMatch(own.keys, expectedDependencyKeys)) {
      return null;
    }
    const reset = capturedDataValue(own.descriptors, "reset")?.value;
    const start = capturedDataValue(own.descriptors, "start")?.value;
    const status = capturedDataValue(own.descriptors, "status")?.value;
    const stderr = capturedDataValue(own.descriptors, "stderr")?.value;
    const stdout = capturedDataValue(own.descriptors, "stdout")?.value;
    const stop = capturedDataValue(own.descriptors, "stop")?.value;
    const test = capturedDataValue(own.descriptors, "test")?.value;
    if (
      typeof reset !== "function" ||
      typeof start !== "function" ||
      typeof status !== "function" ||
      typeof stderr !== "function" ||
      typeof stdout !== "function" ||
      typeof stop !== "function" ||
      typeof test !== "function" ||
      isLocalSupabaseProxy(reset) ||
      isLocalSupabaseProxy(start) ||
      isLocalSupabaseProxy(status) ||
      isLocalSupabaseProxy(stderr) ||
      isLocalSupabaseProxy(stdout) ||
      isLocalSupabaseProxy(stop) ||
      isLocalSupabaseProxy(test)
    ) {
      return null;
    }
    return Object.freeze({
      reset: reset as () => unknown,
      start: start as () => unknown,
      status: status as () => unknown,
      stderr: stderr as (message: string) => void,
      stdout: stdout as (message: string) => void,
      stop: stop as () => unknown,
      test: test as () => unknown,
    });
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

function write(writer: (message: string) => void, message: string): boolean {
  try {
    const returned = Reflect.apply(writer, inertReceiver, [message]);
    sinkRejectedLocalSupabasePromise(returned);
    return true;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return false;
  }
}

function failureMessage(
  command: LocalSupabaseLifecycleCliCommand,
  failure?: LocalSupabaseLifecycleCliFailure,
): string {
  const generic = genericFailureMessages[command];
  return failure === undefined
    ? generic
    : `${generic.slice(0, -1)} (failure: ${failure}).`;
}

function fail(
  dependencies: CapturedDependencies,
  command: LocalSupabaseLifecycleCliCommand,
  failure?: LocalSupabaseLifecycleCliFailure,
): number {
  write(dependencies.stderr, failureMessage(command, failure));
  const remedy = failure === undefined ? undefined : failureRemedies[failure];
  if (remedy !== undefined) write(dependencies.stderr, remedy);
  return 1;
}

export function formatLocalSupabaseReadyStatus(): string {
  return [
    "Local Supabase is ready.",
    `API: http://127.0.0.1:${localSupabaseApiPort}`,
    `PostgreSQL: 127.0.0.1:${localSupabaseDatabasePort} (credentials hidden)`,
    `Studio: http://127.0.0.1:${localSupabaseStudioPort}`,
    `Local mail: http://127.0.0.1:${localSupabaseSmtpPort}`,
    "Local credentials are intentionally hidden by this command.",
  ].join("\n");
}

export function parseLocalSupabaseLifecycleArguments(
  arguments_: readonly string[],
): LocalSupabaseLifecycleCliCommand | null {
  try {
    if (!Array.isArray(arguments_) || isLocalSupabaseProxy(arguments_)) {
      return null;
    }
    const descriptors = Object.getOwnPropertyDescriptors(arguments_);
    const keys = Reflect.ownKeys(descriptors);
    for (const key of keys) {
      const entry = capturedDataValue(descriptors, key);
      if (entry !== null) sinkRejectedLocalSupabasePromise(entry.value);
    }
    if (
      !keys.every((key): key is string => typeof key === "string") ||
      !keysMatch(keys.sort(), ["0", "length"])
    ) {
      return null;
    }
    const argument = capturedDataValue(descriptors, "0");
    const length = capturedDataValue(descriptors, "length");
    if (
      argument === null ||
      length === null ||
      length.value !== 1 ||
      typeof argument.value !== "string"
    ) {
      return null;
    }
    const command = argument.value as LocalSupabaseLifecycleCliCommand;
    return lifecycleCommands.has(command) ? command : null;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

export async function runLocalSupabaseLifecycleCli(
  command: LocalSupabaseLifecycleCliCommand | null,
  suppliedDependencies: LocalSupabaseLifecycleCliDependencies = systemDependencies,
): Promise<number> {
  const dependencies = captureDependencies(suppliedDependencies);
  if (dependencies === null) return 1;
  if (command === null || !lifecycleCommands.has(command)) {
    write(dependencies.stderr, usageMessage);
    return 2;
  }

  const operation = dependencies[command];
  let pending: unknown;
  try {
    pending = Reflect.apply(operation, inertReceiver, []);
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return fail(dependencies, command);
  }
  const observation = await observeLocalSupabaseAsyncValue(pending);
  if (observation.state !== "fulfilled") {
    if (observation.state === "rejected") {
      sinkRejectedLocalSupabasePromise(observation.reason);
    }
    return fail(dependencies, command);
  }
  const result = captureResult(command, observation.value);
  if (result === null) return fail(dependencies, command);
  if (hasOwnLocalSupabaseProperty(result, "failure")) {
    return fail(
      dependencies,
      command,
      (result as { readonly failure: LocalSupabaseLifecycleCliFailure })
        .failure,
    );
  }
  const state = (result as { readonly state: LocalSupabaseLifecycleCliState })
    .state;

  if (command === "reset" && state === "ready") {
    return write(dependencies.stdout, resetCompleteMessage)
      ? 0
      : fail(dependencies, command);
  }
  if (command === "test" && state === "passed") {
    return write(dependencies.stdout, testPassedMessage)
      ? 0
      : fail(dependencies, command);
  }
  if (command === "start" && state === "ready") {
    return write(dependencies.stdout, startReadyMessage)
      ? 0
      : fail(dependencies, command);
  }
  if (command === "stop" && state === "absent") {
    return write(dependencies.stdout, stopCompleteMessage)
      ? 0
      : fail(dependencies, command);
  }
  if (command === "status" && state === "absent") {
    return write(dependencies.stdout, stoppedMessage)
      ? 0
      : fail(dependencies, command);
  }
  if (command === "status" && state === "unsafe") {
    write(dependencies.stderr, unsafeMessage);
    return 1;
  }
  if (command === "status" && state === "ready") {
    return write(dependencies.stdout, formatLocalSupabaseReadyStatus())
      ? 0
      : fail(dependencies, command);
  }
  return fail(dependencies, command);
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  const command = parseLocalSupabaseLifecycleArguments(process.argv.slice(2));
  void runLocalSupabaseLifecycleCli(command).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
    (caught) => {
      sinkRejectedLocalSupabasePromise(caught);
      console.error(unavailableMessage);
      process.exitCode = 1;
    },
  );
}
