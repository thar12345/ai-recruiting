import { types as utilityTypes } from "node:util";

import type { LocalDockerContainerInspection } from "./local-docker-containers.js";
import type { LocalDockerNetworkInspection } from "./local-docker-network.js";
import {
  prepareLocalSupabaseSession,
  type ActiveLocalSupabaseRuntime,
  type LocalSupabaseSessionFailure,
  type LocalSupabaseSessionPreparation,
} from "./local-supabase-session.js";
import {
  verifyLocalSupabaseTopology,
  type LocalSupabaseTopologyRuntime,
  type LocalSupabaseTopologyVerification,
} from "./local-supabase-topology.js";
import {
  localSupabaseIdentity,
  resolveLocalSupabaseIdentity,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";
import type { LocalSupabaseSpawnResult } from "./supabase-runtime.js";

const sessionFailures = new Set<LocalSupabaseSessionFailure>([
  "busy",
  "cleanup",
  "docker",
  "environment",
  "executable",
  "home",
  "identity",
  "lock",
  "session",
]);
const topologyFailures = new Set(["docker", "identity", "probe"] as const);
const readyResult = Object.freeze({ state: "ready" as const });
const dockerInspectionFailure = Object.freeze({ failure: "docker" as const });
const ignoredSpawnFailure = Object.freeze({
  error: new Error("The local Supabase start result is unavailable."),
  signal: null,
  status: null,
  stdout: null,
});
const nativePromiseThen = Promise.prototype.then;
const isNativePromise = utilityTypes.isPromise;

export type LocalSupabaseStartFailure =
  LocalSupabaseSessionFailure | "probe" | "start" | "topology";

export type LocalSupabaseStartResult =
  { readonly failure: LocalSupabaseStartFailure } | { readonly state: "ready" };

export interface LocalSupabaseStartDependencies {
  readonly prepareSession: (
    identity: LocalSupabaseIdentity,
  ) => LocalSupabaseSessionPreparation;
  readonly verifyTopology: (
    runtime: LocalSupabaseTopologyRuntime,
  ) => Promise<LocalSupabaseTopologyVerification>;
}

interface CapturedDependencies {
  readonly prepareSession: (identity: LocalSupabaseIdentity) => unknown;
  readonly verifyTopology: (runtime: LocalSupabaseTopologyRuntime) => unknown;
}

interface CapturedSession {
  readonly dispose: () => boolean;
  readonly runtime: ActiveLocalSupabaseRuntime;
}

type CapturedPreparation =
  | {
      readonly dispose?: () => boolean;
      readonly failure: LocalSupabaseStartFailure;
    }
  | { readonly session: CapturedSession };

type CapturedTopology =
  | { readonly failure: "docker" | "identity" | "probe" | "topology" }
  | { readonly state: "absent" | "ready" | "unsafe" };

const systemDependencies = Object.freeze({
  prepareSession: (identity: LocalSupabaseIdentity) =>
    prepareLocalSupabaseSession(undefined, identity),
  verifyTopology: (runtime: LocalSupabaseTopologyRuntime) =>
    verifyLocalSupabaseTopology(runtime),
} satisfies LocalSupabaseStartDependencies);

function failure(value: LocalSupabaseStartFailure): LocalSupabaseStartResult {
  return Object.freeze({ failure: value });
}

function sortedKeys(value: object): readonly string[] | null {
  try {
    return Object.freeze(Object.keys(value).sort());
  } catch {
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

function exactTrue(operation: () => unknown): boolean {
  try {
    const result = operation();
    sinkRejectedPromise(result);
    return result === true;
  } catch {
    return false;
  }
}

function sinkRejectedPromise(value: unknown): void {
  try {
    if (!Reflect.apply(isNativePromise, utilityTypes, [value])) return;
    Reflect.apply(nativePromiseThen, value, [undefined, () => undefined]);
  } catch {
    // A malformed synchronous capability remains a fixed local failure.
  }
}

function ownedIdentity(
  value: LocalSupabaseIdentity,
): LocalSupabaseIdentity | null {
  if (typeof value !== "object" || value === null) return null;
  try {
    if (!keysMatch(sortedKeys(value), ["networkId", "projectId", "workdir"])) {
      return null;
    }
    const identity = Object.freeze({
      networkId: value.networkId,
      projectId: value.projectId,
      workdir: value.workdir,
    });
    if (
      typeof identity.networkId !== "string" ||
      typeof identity.projectId !== "string" ||
      typeof identity.workdir !== "string"
    ) {
      return null;
    }
    const resolved = resolveLocalSupabaseIdentity(identity.workdir);
    return identity.networkId === resolved.networkId &&
      identity.projectId === resolved.projectId &&
      identity.workdir === resolved.workdir
      ? identity
      : null;
  } catch {
    return null;
  }
}

function identitiesMatch(
  candidate: LocalSupabaseIdentity,
  expected: LocalSupabaseIdentity,
): boolean {
  try {
    const captured = ownedIdentity(candidate);
    return (
      captured !== null &&
      captured.networkId === expected.networkId &&
      captured.projectId === expected.projectId &&
      captured.workdir === expected.workdir
    );
  } catch {
    return false;
  }
}

function identityIsCurrent(identity: LocalSupabaseIdentity): boolean {
  try {
    const current = ownedIdentity(identity);
    return (
      current !== null &&
      current.networkId === identity.networkId &&
      current.projectId === identity.projectId &&
      current.workdir === identity.workdir
    );
  } catch {
    return false;
  }
}

function captureDependencies(
  value: LocalSupabaseStartDependencies,
): CapturedDependencies | null {
  try {
    const prepareSession = value.prepareSession;
    const verifyTopology = value.verifyTopology;
    if (
      typeof prepareSession !== "function" ||
      typeof verifyTopology !== "function"
    ) {
      return null;
    }
    const receiver = Object.freeze(Object.create(null) as object);
    return Object.freeze({
      prepareSession: (identity: LocalSupabaseIdentity): unknown => {
        const preparation: unknown = Reflect.apply(prepareSession, receiver, [
          identity,
        ]);
        sinkRejectedPromise(preparation);
        return preparation;
      },
      verifyTopology: (runtime: LocalSupabaseTopologyRuntime): unknown =>
        Reflect.apply(verifyTopology, receiver, [runtime]),
    });
  } catch {
    return null;
  }
}

function capturedDispose(value: unknown): (() => boolean) | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  try {
    const dispose = (value as { readonly dispose?: unknown }).dispose;
    return typeof dispose === "function"
      ? () => exactTrue(() => Reflect.apply(dispose, value, []))
      : undefined;
  } catch {
    return undefined;
  }
}

function captureRuntime(
  value: unknown,
  expectedIdentity: LocalSupabaseIdentity,
): ActiveLocalSupabaseRuntime | null {
  if (typeof value !== "object" || value === null) return null;
  try {
    if (
      !keysMatch(sortedKeys(value), [
        "desktop",
        "docker",
        "identity",
        "runSupabase",
      ])
    ) {
      return null;
    }
    const desktop = (value as ActiveLocalSupabaseRuntime).desktop;
    const docker = (value as ActiveLocalSupabaseRuntime).docker;
    const runtimeIdentity = (value as ActiveLocalSupabaseRuntime).identity;
    const runSupabase = (value as ActiveLocalSupabaseRuntime).runSupabase;
    if (
      typeof desktop !== "boolean" ||
      typeof docker !== "object" ||
      docker === null ||
      typeof runSupabase !== "function"
    ) {
      return null;
    }
    const identity = ownedIdentity(runtimeIdentity);
    if (
      identity === null ||
      !identitiesMatch(identity, expectedIdentity) ||
      !keysMatch(sortedKeys(docker), [
        "createNetwork",
        "inspectNetwork",
        "inspectProjectContainers",
        "removeProjectContainers",
      ])
    ) {
      return null;
    }
    const createNetwork = docker.createNetwork;
    const inspectNetwork = docker.inspectNetwork;
    const inspectProjectContainers = docker.inspectProjectContainers;
    const removeProjectContainers = docker.removeProjectContainers;
    if (
      typeof createNetwork !== "function" ||
      typeof inspectNetwork !== "function" ||
      typeof inspectProjectContainers !== "function" ||
      typeof removeProjectContainers !== "function"
    ) {
      return null;
    }

    const capturedDocker = Object.freeze({
      createNetwork: (): boolean =>
        exactTrue(() => Reflect.apply(createNetwork, docker, [])),
      inspectNetwork: (): LocalDockerNetworkInspection => {
        try {
          const inspection: unknown = Reflect.apply(inspectNetwork, docker, []);
          sinkRejectedPromise(inspection);
          return inspection as LocalDockerNetworkInspection;
        } catch {
          return dockerInspectionFailure;
        }
      },
      inspectProjectContainers: (): LocalDockerContainerInspection => {
        try {
          const inspection: unknown = Reflect.apply(
            inspectProjectContainers,
            docker,
            [],
          );
          sinkRejectedPromise(inspection);
          return inspection as LocalDockerContainerInspection;
        } catch {
          return dockerInspectionFailure;
        }
      },
      removeProjectContainers: (): boolean =>
        exactTrue(() => Reflect.apply(removeProjectContainers, docker, [])),
    });
    return Object.freeze({
      desktop,
      docker: capturedDocker,
      identity,
      runSupabase: (...arguments_): LocalSupabaseSpawnResult => {
        try {
          const result: unknown = Reflect.apply(runSupabase, value, arguments_);
          sinkRejectedPromise(result);
          return result as LocalSupabaseSpawnResult;
        } catch {
          return ignoredSpawnFailure;
        }
      },
    });
  } catch {
    return null;
  }
}

function captureSession(
  value: unknown,
  expectedIdentity: LocalSupabaseIdentity,
): CapturedPreparation {
  const dispose = capturedDispose(value);
  if (typeof value !== "object" || value === null) {
    return { failure: "session" };
  }
  if (dispose === undefined) return { failure: "cleanup" };
  try {
    if (!keysMatch(sortedKeys(value), ["dispose", "runtime"])) {
      return { dispose, failure: "session" };
    }
    const runtime = captureRuntime(
      (value as { readonly runtime?: unknown }).runtime,
      expectedIdentity,
    );
    return runtime === null
      ? { dispose, failure: "session" }
      : { session: Object.freeze({ dispose, runtime }) };
  } catch {
    return { dispose, failure: "session" };
  }
}

function capturePreparation(
  value: unknown,
  expectedIdentity: LocalSupabaseIdentity,
): CapturedPreparation {
  if (typeof value !== "object" || value === null) {
    return { failure: "session" };
  }
  const keys = sortedKeys(value);
  try {
    if (keysMatch(keys, ["failure"])) {
      const suppliedFailure = (value as { readonly failure?: unknown }).failure;
      return typeof suppliedFailure === "string" &&
        sessionFailures.has(suppliedFailure as LocalSupabaseSessionFailure)
        ? { failure: suppliedFailure as LocalSupabaseSessionFailure }
        : { failure: "session" };
    }
    const captured = captureSession(
      (value as { readonly session?: unknown }).session,
      expectedIdentity,
    );
    return keysMatch(keys, ["session"])
      ? captured
      : "dispose" in captured
        ? { dispose: captured.dispose, failure: "session" }
        : { failure: "session" };
  } catch {
    return keysMatch(keys, ["session"])
      ? { failure: "cleanup" }
      : { failure: "session" };
  }
}

function disposeBounded(dispose: (() => boolean) | undefined): boolean {
  if (dispose === undefined) return true;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (exactTrue(dispose)) return true;
  }
  return false;
}

function finalizeResult(
  result: LocalSupabaseStartResult,
  dispose: (() => boolean) | undefined,
  identity: LocalSupabaseIdentity,
): LocalSupabaseStartResult {
  if (!disposeBounded(dispose)) return failure("cleanup");
  if ("failure" in result && result.failure === "cleanup") return result;
  return identityIsCurrent(identity) ? result : failure("identity");
}

function captureTopology(value: unknown): CapturedTopology {
  if (typeof value !== "object" || value === null) {
    return { failure: "topology" };
  }
  try {
    const keys = sortedKeys(value);
    if (keysMatch(keys, ["failure"])) {
      const suppliedFailure = (value as { readonly failure?: unknown }).failure;
      return typeof suppliedFailure === "string" &&
        topologyFailures.has(suppliedFailure as "docker" | "identity" | "probe")
        ? { failure: suppliedFailure as "docker" | "identity" | "probe" }
        : { failure: "topology" };
    }
    if (keysMatch(keys, ["state"])) {
      const state = (value as { readonly state?: unknown }).state;
      return state === "absent" || state === "ready" || state === "unsafe"
        ? { state }
        : { failure: "topology" };
    }
    return { failure: "topology" };
  } catch {
    return { failure: "topology" };
  }
}

function startSucceeded(value: unknown): boolean {
  try {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return false;
    }
    if (!keysMatch(sortedKeys(value), ["signal", "status", "stdout"])) {
      return false;
    }
    const signal = (value as { readonly signal?: unknown }).signal;
    const status = (value as { readonly status?: unknown }).status;
    return signal === null && status === 0;
  } catch {
    return false;
  }
}

async function verifiedTopology(
  dependencies: CapturedDependencies,
  runtime: ActiveLocalSupabaseRuntime,
): Promise<CapturedTopology> {
  if (!identityIsCurrent(runtime.identity)) return { failure: "identity" };
  try {
    const topology = captureTopology(
      await dependencies.verifyTopology(runtime),
    );
    return identityIsCurrent(runtime.identity)
      ? topology
      : { failure: "identity" };
  } catch {
    return identityIsCurrent(runtime.identity)
      ? { failure: "topology" }
      : { failure: "identity" };
  }
}

async function removeAndProveAbsent(
  dependencies: CapturedDependencies,
  runtime: ActiveLocalSupabaseRuntime,
): Promise<boolean> {
  if (!identityIsCurrent(runtime.identity)) return false;
  runtime.docker.removeProjectContainers();
  const verification = await verifiedTopology(dependencies, runtime);
  return "state" in verification && verification.state === "absent";
}

async function executeStart(
  dependencies: CapturedDependencies,
  runtime: ActiveLocalSupabaseRuntime,
): Promise<LocalSupabaseStartResult> {
  const initial = await verifiedTopology(dependencies, runtime);
  if ("failure" in initial) return failure(initial.failure);
  if (initial.state === "ready") return readyResult;
  if (
    initial.state === "unsafe" &&
    !(await removeAndProveAbsent(dependencies, runtime))
  ) {
    return failure("cleanup");
  }

  if (!identityIsCurrent(runtime.identity)) return failure("identity");
  const networkCreated = runtime.docker.createNetwork();
  const afterNetwork = await verifiedTopology(dependencies, runtime);
  if ("failure" in afterNetwork) return failure(afterNetwork.failure);
  if (afterNetwork.state !== "absent") return failure("topology");
  if (!networkCreated) return failure("docker");

  if (!identityIsCurrent(runtime.identity)) return failure("identity");
  const started = startSucceeded(runtime.runSupabase("start"));
  const afterStart = await verifiedTopology(dependencies, runtime);
  if (started && "state" in afterStart && afterStart.state === "ready") {
    return readyResult;
  }

  const primary = !started
    ? "start"
    : "failure" in afterStart
      ? afterStart.failure
      : afterStart.state === "unsafe"
        ? "topology"
        : "start";
  return (await removeAndProveAbsent(dependencies, runtime))
    ? failure(primary)
    : failure("cleanup");
}

export async function startLocalSupabase(
  suppliedDependencies: LocalSupabaseStartDependencies = systemDependencies,
  suppliedIdentity: LocalSupabaseIdentity = localSupabaseIdentity,
): Promise<LocalSupabaseStartResult> {
  const identity = ownedIdentity(suppliedIdentity);
  if (identity === null) return failure("identity");
  const dependencies = captureDependencies(suppliedDependencies);
  if (dependencies === null) return failure("session");
  if (!identityIsCurrent(identity)) return failure("identity");

  let suppliedPreparation: unknown;
  try {
    suppliedPreparation = dependencies.prepareSession(identity);
  } catch {
    return failure("session");
  }
  const preparation = capturePreparation(suppliedPreparation, identity);
  if ("failure" in preparation) {
    const result =
      preparation.failure === "cleanup" || identityIsCurrent(identity)
        ? failure(preparation.failure)
        : failure("identity");
    return finalizeResult(result, preparation.dispose, identity);
  }

  if (!identityIsCurrent(identity)) {
    return finalizeResult(
      failure("identity"),
      preparation.session.dispose,
      identity,
    );
  }

  let result: LocalSupabaseStartResult;
  try {
    result = await executeStart(dependencies, preparation.session.runtime);
  } catch {
    result = failure("topology");
  }
  return finalizeResult(result, preparation.session.dispose, identity);
}
