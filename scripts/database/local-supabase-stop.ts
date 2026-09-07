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

const absentResult = freezeLocalSupabaseAsyncResult({
  state: "absent" as const,
});

export type LocalSupabaseStopResult = LocalSupabaseLifecycleResult<"absent">;

export type LocalSupabaseStopFailure = Extract<
  LocalSupabaseStopResult,
  { readonly failure: string }
>["failure"];

export type LocalSupabaseStopDependencies = LocalSupabaseLifecycleDependencies;

const stopFailures = new Set<LocalSupabaseStopFailure>([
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

function failure(value: LocalSupabaseStopFailure): LocalSupabaseStopResult {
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

function topologyFailed(
  value: LocalSupabaseLifecycleTopology,
): value is Extract<
  LocalSupabaseLifecycleTopology,
  { readonly failure: string }
> {
  return hasOwnLocalSupabaseProperty(value, "failure");
}

function stopFailed(
  value: LocalSupabaseStopResult,
): value is Extract<LocalSupabaseStopResult, { readonly failure: string }> {
  return hasOwnLocalSupabaseProperty(value, "failure");
}

function topologyIsAbsent(value: LocalSupabaseLifecycleTopology): boolean {
  return (
    hasOwnLocalSupabaseProperty(value, "state") &&
    (value as { readonly state?: unknown }).state === "absent"
  );
}

function captureStopResult(
  value: unknown,
): CapturedLocalSupabaseLifecycleResult<LocalSupabaseStopResult> | null {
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

    let result: LocalSupabaseStopResult;
    if (keysMatch(keys, ["state"]) && suppliedFailure.state === "missing") {
      if (suppliedState.state !== "value" || suppliedState.value !== "absent") {
        return null;
      }
      result = absentResult;
    } else if (
      keysMatch(keys, ["failure"]) &&
      suppliedState.state === "missing" &&
      suppliedFailure.state === "value" &&
      typeof suppliedFailure.value === "string" &&
      stopFailures.has(suppliedFailure.value as LocalSupabaseStopFailure)
    ) {
      result = failure(suppliedFailure.value as LocalSupabaseStopFailure);
    } else {
      return null;
    }

    const cleanup = stopFailed(result) && result.failure === "cleanup";
    return Object.freeze({ cleanup, result });
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

/**
 * Release this worktree's Docker network once its topology is proven absent.
 *
 * Every worktree derives its own project ID, so a network left behind by every
 * stop consumes one of Docker's predefined address pools until no stack on the
 * machine can start. The exact remover refuses an unsafe, unreadable or still
 * attached network, and `docker network rm` refuses one that is still in use.
 *
 * A refusal is deliberately not surfaced: the stop contract is that the
 * containers are down and the volumes are preserved, both already proven here,
 * and a network Docker declined to release is reclaimed by the next stop.
 */
function releasedNetworkResult(
  context: LocalSupabaseLifecycleContext,
): LocalSupabaseStopResult {
  if (context.identityIsCurrent()) context.runtime.docker.removeNetwork();
  return absentResult;
}

async function executeStop(
  context: LocalSupabaseLifecycleContext,
): Promise<LocalSupabaseStopResult> {
  const initial = await context.verifyTopology();
  if (topologyFailed(initial)) {
    // Host probing is not an ownership authority. The topology verifier emits
    // `probe` only after proving an exact ready Docker snapshot, and the exact
    // remover independently revalidates every owned ID before mutation.
    if (initial.failure !== "probe") return failure(initial.failure);
  } else if (topologyIsAbsent(initial)) {
    return releasedNetworkResult(context);
  }

  if (!context.identityIsCurrent()) return failure("identity");
  context.runtime.docker.removeProjectContainers();

  const final = await context.verifyTopology();
  return topologyIsAbsent(final)
    ? releasedNetworkResult(context)
    : failure("cleanup");
}

/**
 * Stop only the exact containers owned by this physical worktree.
 *
 * The Supabase CLI stop command prunes by project label, so the local lifecycle
 * intentionally uses the captured exact-ID Docker capability instead. This
 * worktree's own network is released afterwards; volume lifecycle remains
 * separate.
 */
export async function stopLocalSupabase(
  suppliedDependencies: LocalSupabaseStopDependencies = systemLocalSupabaseLifecycleDependencies,
  suppliedIdentity: LocalSupabaseIdentity = localSupabaseIdentity,
): Promise<LocalSupabaseStopResult> {
  return runLocalSupabaseLifecycleOperation(
    executeStop,
    captureStopResult,
    suppliedDependencies,
    suppliedIdentity,
  );
}
