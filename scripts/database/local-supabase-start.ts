import { freezeLocalSupabaseAsyncResult } from "./local-supabase-async-boundary.js";
import {
  captureLocalSupabasePropertyReader,
  hasOwnLocalSupabaseProperty,
  isLocalSupabaseRecordShape,
  runLocalSupabaseLifecycleOperation,
  sinkRejectedLocalSupabasePromise,
  systemLocalSupabaseLifecycleDependencies,
  type CapturedLocalSupabaseLifecycleResult,
  type LocalSupabaseLifecycleContext,
  type LocalSupabaseLifecycleDependencies,
  type LocalSupabaseLifecycleResult,
  type LocalSupabaseLifecycleTopology,
} from "./local-supabase-transaction.js";
import {
  localSupabaseIdentity,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";

const readyResult = freezeLocalSupabaseAsyncResult({ state: "ready" as const });

export type LocalSupabaseStartResult = LocalSupabaseLifecycleResult<
  "ready",
  "start"
>;

export type LocalSupabaseStartFailure = Extract<
  LocalSupabaseStartResult,
  { readonly failure: string }
>["failure"];

export type LocalSupabaseStartDependencies = LocalSupabaseLifecycleDependencies;

const startFailures = new Set<LocalSupabaseStartFailure>([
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
  "start",
  "topology",
]);

function failure(value: LocalSupabaseStartFailure): LocalSupabaseStartResult {
  return freezeLocalSupabaseAsyncResult({ failure: value });
}

function sortedKeys(value: object): readonly string[] | null {
  if (!isLocalSupabaseRecordShape(value)) return null;
  try {
    return Object.freeze(Object.keys(value).sort());
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

function keysMatch(
  actual: readonly string[] | null,
  expected: readonly string[],
): boolean {
  return (
    actual !== null &&
    actual.length === expected.length &&
    expected.every((key, index) => actual[index] === key)
  );
}

function isPropertyContainer(value: unknown): value is object {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}

function startFailed(
  value: LocalSupabaseStartResult,
): value is Extract<LocalSupabaseStartResult, { readonly failure: string }> {
  return hasOwnLocalSupabaseProperty(value, "failure");
}

function topologyFailed(
  value: LocalSupabaseLifecycleTopology,
): value is Extract<
  LocalSupabaseLifecycleTopology,
  { readonly failure: string }
> {
  return hasOwnLocalSupabaseProperty(value, "failure");
}

function topologyHasState(
  value: LocalSupabaseLifecycleTopology,
): value is Extract<
  LocalSupabaseLifecycleTopology,
  { readonly state: string }
> {
  return hasOwnLocalSupabaseProperty(value, "state");
}

function captureStartResult(
  value: unknown,
): CapturedLocalSupabaseLifecycleResult<LocalSupabaseStartResult> | null {
  if (!isPropertyContainer(value)) {
    return null;
  }
  try {
    const readFailure = captureLocalSupabasePropertyReader(
      value,
      "failure",
      "read",
      "inherited",
    );
    const readState = captureLocalSupabasePropertyReader(
      value,
      "state",
      "read",
      "inherited",
    );
    const suppliedFailure = readFailure();
    const suppliedState = readState();
    const keys = sortedKeys(value);
    if (!isLocalSupabaseRecordShape(value)) return null;
    if (
      keysMatch(keys, ["failure"]) &&
      suppliedFailure.state === "value" &&
      suppliedFailure.value === "cleanup"
    ) {
      return Object.freeze({ cleanup: true, result: failure("cleanup") });
    }
    let result: LocalSupabaseStartResult;
    if (keysMatch(keys, ["state"]) && suppliedFailure.state === "missing") {
      const state =
        suppliedState.state === "value" ? suppliedState.value : undefined;
      if (state !== "ready") return null;
      result = readyResult;
    } else if (
      keysMatch(keys, ["failure"]) &&
      suppliedState.state === "missing"
    ) {
      const failureValue =
        suppliedFailure.state === "value" ? suppliedFailure.value : undefined;
      if (
        typeof failureValue !== "string" ||
        !startFailures.has(failureValue as LocalSupabaseStartFailure)
      ) {
        return null;
      }
      result = failure(failureValue as LocalSupabaseStartFailure);
    } else {
      return null;
    }
    return Object.freeze({
      cleanup: startFailed(result) && result.failure === "cleanup",
      result,
    });
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

function startSucceeded(value: unknown): boolean {
  try {
    if (!isPropertyContainer(value)) {
      return false;
    }
    const readError = captureLocalSupabasePropertyReader(
      value,
      "error",
      "skip",
      "inherited",
    );
    const readSignal = captureLocalSupabasePropertyReader(value, "signal");
    const readStatus = captureLocalSupabasePropertyReader(value, "status");
    const readStdout = captureLocalSupabasePropertyReader(
      value,
      "stdout",
      "skip",
    );
    const suppliedError = readError();
    const suppliedSignal = readSignal();
    const suppliedStatus = readStatus();
    const suppliedStdout = readStdout();
    const keys = sortedKeys(value);
    if (
      !isLocalSupabaseRecordShape(value) ||
      !keysMatch(keys, ["signal", "status", "stdout"]) ||
      suppliedError.state !== "missing" ||
      suppliedSignal.state !== "value" ||
      suppliedStatus.state !== "value" ||
      (suppliedStdout.state !== "value" && suppliedStdout.state !== "skipped")
    ) {
      return false;
    }
    return suppliedSignal.value === null && suppliedStatus.value === 0;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return false;
  }
}

async function removeAndProveAbsent(
  context: LocalSupabaseLifecycleContext,
): Promise<boolean> {
  context.runtime.docker.removeProjectContainers();
  const verification = await context.verifyTopology();
  return topologyHasState(verification) && verification.state === "absent";
}

async function executeStart(
  context: LocalSupabaseLifecycleContext,
): Promise<LocalSupabaseStartResult> {
  const initial = await context.verifyTopology();
  if (topologyFailed(initial)) {
    return failure(initial.failure);
  }
  if (initial.state === "ready") return readyResult;
  if (initial.state === "unsafe" && !(await removeAndProveAbsent(context))) {
    return failure("cleanup");
  }

  if (!context.identityIsCurrent()) return failure("identity");
  const networkCreated = context.runtime.docker.createNetwork();
  const afterNetwork = await context.verifyTopology();
  if (topologyFailed(afterNetwork)) {
    return failure(afterNetwork.failure);
  }
  if (afterNetwork.state !== "absent") return failure("topology");
  if (!networkCreated) return failure("docker");

  if (!context.identityIsCurrent()) return failure("identity");
  const started = startSucceeded(context.runtime.runSupabase("start"));
  const afterStart = await context.verifyTopology();
  if (started && topologyHasState(afterStart) && afterStart.state === "ready") {
    return readyResult;
  }

  const primary = !started
    ? "start"
    : topologyFailed(afterStart)
      ? afterStart.failure
      : afterStart.state === "unsafe"
        ? "topology"
        : "start";
  return (await removeAndProveAbsent(context))
    ? failure(primary)
    : failure("cleanup");
}

export async function startLocalSupabase(
  suppliedDependencies: LocalSupabaseStartDependencies = systemLocalSupabaseLifecycleDependencies,
  suppliedIdentity: LocalSupabaseIdentity = localSupabaseIdentity,
): Promise<LocalSupabaseStartResult> {
  return runLocalSupabaseLifecycleOperation(
    executeStart,
    captureStartResult,
    suppliedDependencies,
    suppliedIdentity,
  );
}
