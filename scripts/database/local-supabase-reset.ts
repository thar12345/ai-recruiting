import { freezeLocalSupabaseAsyncResult } from "./local-supabase-async-boundary.js";
import { localSupabaseCommandSucceeded } from "./local-supabase-command-result.js";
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

export type LocalSupabaseResetResult = LocalSupabaseLifecycleResult<
  "ready",
  "reset"
>;

export type LocalSupabaseResetFailure = Extract<
  LocalSupabaseResetResult,
  { readonly failure: string }
>["failure"];

export type LocalSupabaseResetDependencies = LocalSupabaseLifecycleDependencies;

const resetFailures = new Set<LocalSupabaseResetFailure>([
  "busy",
  "cleanup",
  "docker",
  "environment",
  "executable",
  "home",
  "identity",
  "lock",
  "probe",
  "reset",
  "session",
  "topology",
]);

function failure(value: LocalSupabaseResetFailure): LocalSupabaseResetResult {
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

function resetFailed(
  value: LocalSupabaseResetResult,
): value is Extract<LocalSupabaseResetResult, { readonly failure: string }> {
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

function captureResetResult(
  value: unknown,
): CapturedLocalSupabaseLifecycleResult<LocalSupabaseResetResult> | null {
  if (!isPropertyContainer(value)) return null;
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

    let result: LocalSupabaseResetResult;
    if (
      keysMatch(keys, ["state"]) &&
      suppliedFailure.state === "missing" &&
      suppliedState.state === "value" &&
      suppliedState.value === "ready"
    ) {
      result = readyResult;
    } else if (
      keysMatch(keys, ["failure"]) &&
      suppliedState.state === "missing" &&
      suppliedFailure.state === "value" &&
      typeof suppliedFailure.value === "string" &&
      resetFailures.has(suppliedFailure.value as LocalSupabaseResetFailure)
    ) {
      result = failure(suppliedFailure.value as LocalSupabaseResetFailure);
    } else {
      return null;
    }

    return Object.freeze({
      cleanup: resetFailed(result) && result.failure === "cleanup",
      result,
    });
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

async function removeAndProveAbsent(
  context: LocalSupabaseLifecycleContext,
): Promise<boolean> {
  if (!context.identityIsCurrent()) return false;
  context.runtime.docker.removeProjectContainers();
  const verification = await context.verifyTopology();
  return topologyHasState(verification) && verification.state === "absent";
}

async function executeReset(
  context: LocalSupabaseLifecycleContext,
): Promise<LocalSupabaseResetResult> {
  const initial = await context.verifyTopology();
  if (topologyFailed(initial)) return failure(initial.failure);
  if (initial.state !== "ready") return failure("topology");

  if (!context.identityIsCurrent()) return failure("identity");
  const reset = localSupabaseCommandSucceeded(
    context.runtime.runSupabase("reset"),
  );
  const final = await context.verifyTopology();
  if (reset && topologyHasState(final) && final.state === "ready") {
    return readyResult;
  }

  const primary = !reset
    ? "reset"
    : topologyFailed(final)
      ? final.failure
      : "topology";
  if (topologyHasState(final) && final.state === "absent") {
    return failure(primary);
  }
  return (await removeAndProveAbsent(context))
    ? failure(primary)
    : failure("cleanup");
}

/**
 * Reset only a fully verified local database through the pinned CLI runtime.
 *
 * This boundary accepts no target or argument overrides and never retries the
 * destructive command. A later executable adapter may start the stack first;
 * reset always rechecks readiness under its own worktree lock.
 */
export async function resetLocalSupabase(
  suppliedDependencies: LocalSupabaseResetDependencies = systemLocalSupabaseLifecycleDependencies,
  suppliedIdentity: LocalSupabaseIdentity = localSupabaseIdentity,
): Promise<LocalSupabaseResetResult> {
  return runLocalSupabaseLifecycleOperation(
    executeReset,
    captureResetResult,
    suppliedDependencies,
    suppliedIdentity,
  );
}
