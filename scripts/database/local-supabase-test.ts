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

const passedResult = freezeLocalSupabaseAsyncResult({
  state: "passed" as const,
});

export type LocalSupabaseTestResult = LocalSupabaseLifecycleResult<
  "passed",
  "test"
>;

export type LocalSupabaseTestFailure = Extract<
  LocalSupabaseTestResult,
  { readonly failure: string }
>["failure"];

export type LocalSupabaseTestDependencies = LocalSupabaseLifecycleDependencies;

const testFailures = new Set<LocalSupabaseTestFailure>([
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
  "test",
  "topology",
]);

function failure(value: LocalSupabaseTestFailure): LocalSupabaseTestResult {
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

function testFailed(
  value: LocalSupabaseTestResult,
): value is Extract<LocalSupabaseTestResult, { readonly failure: string }> {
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

function captureTestResult(
  value: unknown,
): CapturedLocalSupabaseLifecycleResult<LocalSupabaseTestResult> | null {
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

    let result: LocalSupabaseTestResult;
    if (
      keysMatch(keys, ["state"]) &&
      suppliedFailure.state === "missing" &&
      suppliedState.state === "value" &&
      suppliedState.value === "passed"
    ) {
      result = passedResult;
    } else if (
      keysMatch(keys, ["failure"]) &&
      suppliedState.state === "missing" &&
      suppliedFailure.state === "value" &&
      typeof suppliedFailure.value === "string" &&
      testFailures.has(suppliedFailure.value as LocalSupabaseTestFailure)
    ) {
      result = failure(suppliedFailure.value as LocalSupabaseTestFailure);
    } else {
      return null;
    }

    return Object.freeze({
      cleanup: testFailed(result) && result.failure === "cleanup",
      result,
    });
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

async function executeDatabaseTest(
  context: LocalSupabaseLifecycleContext,
): Promise<LocalSupabaseTestResult> {
  const topology = await context.verifyTopology();
  if (topologyFailed(topology)) return failure(topology.failure);
  if (topology.state !== "ready") return failure("topology");

  if (!context.identityIsCurrent()) return failure("identity");
  return localSupabaseCommandSucceeded(context.runtime.runSupabase("test"))
    ? passedResult
    : failure("test");
}

/**
 * Run the pinned local pgTAP command against an exactly ready worktree stack.
 *
 * Diagnostics remain attached directly to the developer terminal by the
 * runtime. This structured boundary returns fixed categories only and never
 * captures, replays, or serializes test output.
 */
export async function testLocalSupabaseDatabase(
  suppliedDependencies: LocalSupabaseTestDependencies = systemLocalSupabaseLifecycleDependencies,
  suppliedIdentity: LocalSupabaseIdentity = localSupabaseIdentity,
): Promise<LocalSupabaseTestResult> {
  return runLocalSupabaseLifecycleOperation(
    executeDatabaseTest,
    captureTestResult,
    suppliedDependencies,
    suppliedIdentity,
  );
}
