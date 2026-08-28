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

export type LocalSupabaseStatusState = "absent" | "ready" | "unsafe";

export type LocalSupabaseStatusResult =
  LocalSupabaseLifecycleResult<LocalSupabaseStatusState>;

export type LocalSupabaseStatusFailure = Extract<
  LocalSupabaseStatusResult,
  { readonly failure: string }
>["failure"];

export type LocalSupabaseStatusDependencies =
  LocalSupabaseLifecycleDependencies;

const statusFailures = new Set<LocalSupabaseStatusFailure>([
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
]);
const statusStates = new Set<LocalSupabaseStatusState>([
  "absent",
  "ready",
  "unsafe",
]);

function failure(value: LocalSupabaseStatusFailure): LocalSupabaseStatusResult {
  return freezeLocalSupabaseAsyncResult({ failure: value });
}

function state(value: LocalSupabaseStatusState): LocalSupabaseStatusResult {
  return freezeLocalSupabaseAsyncResult({ state: value });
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

function statusFailed(
  value: LocalSupabaseStatusResult,
): value is Extract<LocalSupabaseStatusResult, { readonly failure: string }> {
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

function captureStatusResult(
  value: unknown,
): CapturedLocalSupabaseLifecycleResult<LocalSupabaseStatusResult> | null {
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

    let result: LocalSupabaseStatusResult;
    if (
      keysMatch(keys, ["state"]) &&
      suppliedFailure.state === "missing" &&
      suppliedState.state === "value" &&
      typeof suppliedState.value === "string" &&
      statusStates.has(suppliedState.value as LocalSupabaseStatusState)
    ) {
      result = state(suppliedState.value as LocalSupabaseStatusState);
    } else if (
      keysMatch(keys, ["failure"]) &&
      suppliedState.state === "missing" &&
      suppliedFailure.state === "value" &&
      typeof suppliedFailure.value === "string" &&
      statusFailures.has(suppliedFailure.value as LocalSupabaseStatusFailure)
    ) {
      result = failure(suppliedFailure.value as LocalSupabaseStatusFailure);
    } else {
      return null;
    }

    return Object.freeze({
      cleanup: statusFailed(result) && result.failure === "cleanup",
      result,
    });
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

async function executeStatus(
  context: LocalSupabaseLifecycleContext,
): Promise<LocalSupabaseStatusResult> {
  const topology = await context.verifyTopology();
  return topologyFailed(topology)
    ? failure(topology.failure)
    : state(topology.state);
}

/**
 * Read the exact local Docker topology under the shared lifecycle lock.
 *
 * This boundary never invokes the Supabase CLI, whose status payload contains
 * credentials. Human-readable fixed endpoints belong to the later executable
 * adapter, not this topology result.
 */
export async function statusLocalSupabase(
  suppliedDependencies: LocalSupabaseStatusDependencies = systemLocalSupabaseLifecycleDependencies,
  suppliedIdentity: LocalSupabaseIdentity = localSupabaseIdentity,
): Promise<LocalSupabaseStatusResult> {
  return runLocalSupabaseLifecycleOperation(
    executeStatus,
    captureStatusResult,
    suppliedDependencies,
    suppliedIdentity,
  );
}
