import type { LocalDockerContainerInspection } from "./local-docker-containers.js";
import type { LocalDockerNetworkInspection } from "./local-docker-network.js";
import {
  freezeLocalSupabaseAsyncResult,
  isLocalSupabaseNativePromise,
  isLocalSupabaseProxy,
  observeLocalSupabaseAsyncValue,
  sinkRejectedLocalSupabasePromise,
} from "./local-supabase-async-boundary.js";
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

export { sinkRejectedLocalSupabasePromise };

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
const dockerInspectionFailure = Object.freeze({ failure: "docker" as const });
const ignoredSpawnFailure = Object.freeze({
  error: new Error("The local Supabase operation result is unavailable."),
  signal: null,
  status: null,
  stdout: null,
});
const nativeObjectHasOwn = Object.hasOwn;

export type LocalSupabaseLifecycleFailure =
  LocalSupabaseSessionFailure | "probe" | "topology";

export type LocalSupabaseLifecycleResult<
  State extends string,
  Failure extends string = never,
> =
  | { readonly failure: LocalSupabaseLifecycleFailure | Failure }
  | { readonly state: State };

export interface CapturedLocalSupabaseLifecycleResult<Result extends object> {
  readonly cleanup: boolean;
  readonly result: Result;
}

export type LocalSupabaseLifecycleResultCapture<Result extends object> = (
  value: unknown,
) => CapturedLocalSupabaseLifecycleResult<Result> | null;

export type LocalSupabaseLifecycleTopology =
  | { readonly failure: "docker" | "identity" | "probe" | "topology" }
  | { readonly state: "absent" | "ready" | "unsafe" };

export interface LocalSupabaseLifecycleContext {
  readonly identityIsCurrent: () => boolean;
  readonly runtime: ActiveLocalSupabaseRuntime;
  readonly verifyTopology: () => Promise<LocalSupabaseLifecycleTopology>;
}

export interface LocalSupabaseLifecycleDependencies {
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

export type CapturedLocalSupabasePropertyRead =
  | { readonly state: "missing" | "skipped" | "unavailable" }
  | { readonly state: "value"; readonly value: unknown };

export type LocalSupabasePropertyReader =
  () => CapturedLocalSupabasePropertyRead;

type CapturedPreparation =
  | {
      readonly dispose?: () => boolean;
      readonly failure: LocalSupabaseLifecycleFailure;
    }
  | { readonly session: CapturedSession };

export const systemLocalSupabaseLifecycleDependencies = Object.freeze({
  prepareSession: (identity: LocalSupabaseIdentity) =>
    prepareLocalSupabaseSession(undefined, identity),
  verifyTopology: (runtime: LocalSupabaseTopologyRuntime) =>
    verifyLocalSupabaseTopology(runtime),
} satisfies LocalSupabaseLifecycleDependencies);

function failure(
  value: LocalSupabaseLifecycleFailure,
): LocalSupabaseLifecycleResult<never> {
  return freezeLocalSupabaseAsyncResult({ failure: value });
}

function sortedKeys(value: object): readonly string[] | null {
  if (isLocalSupabaseProxy(value)) return null;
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

export function hasOwnLocalSupabaseProperty<Value extends object>(
  value: Value,
  property: PropertyKey,
): boolean {
  if (isLocalSupabaseProxy(value)) return false;
  try {
    return (
      Reflect.apply(nativeObjectHasOwn, Object, [value, property]) === true
    );
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return false;
  }
}

function preparationFailed(
  value: CapturedPreparation,
): value is Extract<CapturedPreparation, { readonly failure: string }> {
  return hasOwnLocalSupabaseProperty(value, "failure");
}

function exactTrue(operation: () => unknown): boolean {
  try {
    const result = operation();
    sinkRejectedLocalSupabasePromise(result);
    return result === true;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return false;
  }
}

function isPropertyContainer(value: unknown): value is object {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}

export function isLocalSupabaseRecordShape(value: unknown): value is object {
  try {
    if (
      typeof value !== "object" ||
      value === null ||
      isLocalSupabaseProxy(value) ||
      Array.isArray(value)
    ) {
      return false;
    }
    const promise = isLocalSupabaseNativePromise(value);
    if (promise) sinkRejectedLocalSupabasePromise(value);
    return !promise;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return false;
  }
}

function ownedIdentity(value: unknown): LocalSupabaseIdentity | null {
  if (!isPropertyContainer(value)) return null;
  try {
    const readNetworkId = captureLocalSupabasePropertyReader(
      value,
      "networkId",
    );
    const readProjectId = captureLocalSupabasePropertyReader(
      value,
      "projectId",
    );
    const readWorkdir = captureLocalSupabasePropertyReader(value, "workdir");
    const suppliedNetworkId = readNetworkId();
    const suppliedProjectId = readProjectId();
    const suppliedWorkdir = readWorkdir();
    const keys = sortedKeys(value);
    if (
      !isLocalSupabaseRecordShape(value) ||
      !keysMatch(keys, ["networkId", "projectId", "workdir"]) ||
      suppliedNetworkId.state !== "value" ||
      suppliedProjectId.state !== "value" ||
      suppliedWorkdir.state !== "value"
    ) {
      return null;
    }
    const networkId = suppliedNetworkId.value;
    const projectId = suppliedProjectId.value;
    const workdir = suppliedWorkdir.value;
    if (
      typeof networkId !== "string" ||
      typeof projectId !== "string" ||
      typeof workdir !== "string"
    ) {
      return null;
    }
    const identity = Object.freeze({ networkId, projectId, workdir });
    const resolved = resolveLocalSupabaseIdentity(workdir);
    return identity.networkId === resolved.networkId &&
      identity.projectId === resolved.projectId &&
      identity.workdir === resolved.workdir
      ? identity
      : null;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

function identitiesMatch(
  candidate: unknown,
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
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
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
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return false;
  }
}

function captureDependencies(
  value: LocalSupabaseLifecycleDependencies,
): CapturedDependencies | null {
  try {
    const readPrepareSession = captureLocalSupabasePropertyReader(
      value,
      "prepareSession",
      "read",
      "inherited",
    );
    const readVerifyTopology = captureLocalSupabasePropertyReader(
      value,
      "verifyTopology",
      "read",
      "inherited",
    );
    const suppliedPrepareSession = readPrepareSession();
    const suppliedVerifyTopology = readVerifyTopology();
    const prepareSession =
      suppliedPrepareSession.state === "value"
        ? suppliedPrepareSession.value
        : undefined;
    const verifyTopology =
      suppliedVerifyTopology.state === "value"
        ? suppliedVerifyTopology.value
        : undefined;
    if (
      !isLocalSupabaseRecordShape(value) ||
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
        sinkRejectedLocalSupabasePromise(preparation);
        return preparation;
      },
      verifyTopology: (runtime: LocalSupabaseTopologyRuntime): unknown =>
        Reflect.apply(verifyTopology, receiver, [runtime]),
    });
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

function capturedDispose(
  value: object,
  suppliedDispose: CapturedLocalSupabasePropertyRead,
): (() => boolean) | undefined {
  const dispose =
    suppliedDispose.state === "value" ? suppliedDispose.value : undefined;
  return typeof dispose === "function"
    ? () => exactTrue(() => Reflect.apply(dispose, value, []))
    : undefined;
}

export function captureLocalSupabasePropertyReader(
  value: object,
  property: string,
  accessor: "read" | "skip" = "read",
  lookup: "inherited" | "own" = "own",
): LocalSupabasePropertyReader {
  const unavailable = Object.freeze({ state: "unavailable" as const });
  if (isLocalSupabaseProxy(value)) return () => unavailable;
  try {
    let owner: object | null = value;
    let descriptor: PropertyDescriptor | undefined;
    const visited = new Set<object>();
    while (owner !== null && !visited.has(owner)) {
      if (isLocalSupabaseProxy(owner)) return () => unavailable;
      visited.add(owner);
      descriptor = Object.getOwnPropertyDescriptor(owner, property);
      if (descriptor !== undefined || lookup === "own") break;
      const prototype = Object.getPrototypeOf(owner);
      sinkRejectedLocalSupabasePromise(prototype);
      owner = prototype;
    }
    if (descriptor === undefined) {
      const captured = Object.freeze({ state: "missing" as const });
      return () => captured;
    }
    if (hasOwnLocalSupabaseProperty(descriptor, "value")) {
      const value = descriptor.value;
      sinkRejectedLocalSupabasePromise(value);
      const captured = Object.freeze({ state: "value" as const, value });
      return () => captured;
    }
    if (accessor === "skip") {
      const captured = Object.freeze({ state: "skipped" as const });
      return () => captured;
    }
    const getter = descriptor.get;
    if (getter === undefined) {
      const captured = Object.freeze({
        state: "value" as const,
        value: undefined,
      });
      return () => captured;
    }
    let captured: CapturedLocalSupabasePropertyRead | undefined;
    return () => {
      if (captured !== undefined) return captured;
      captured = unavailable;
      try {
        const observed: unknown = Reflect.apply(getter, value, []);
        sinkRejectedLocalSupabasePromise(observed);
        captured = Object.freeze({ state: "value", value: observed });
      } catch (caught) {
        sinkRejectedLocalSupabasePromise(caught);
        // The memoized unavailable read is the fixed local projection.
      }
      return captured;
    };
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return () => unavailable;
  }
}

function captureRuntime(
  value: unknown,
  expectedIdentity: LocalSupabaseIdentity,
): ActiveLocalSupabaseRuntime | null {
  if (!isPropertyContainer(value)) return null;
  try {
    const readDesktop = captureLocalSupabasePropertyReader(
      value,
      "desktop",
      "read",
      "inherited",
    );
    const readDocker = captureLocalSupabasePropertyReader(
      value,
      "docker",
      "read",
      "inherited",
    );
    const readIdentity = captureLocalSupabasePropertyReader(
      value,
      "identity",
      "read",
      "inherited",
    );
    const readRunSupabase = captureLocalSupabasePropertyReader(
      value,
      "runSupabase",
      "read",
      "inherited",
    );
    const suppliedDesktop = readDesktop();
    const suppliedDocker = readDocker();
    const suppliedIdentity = readIdentity();
    const suppliedRunSupabase = readRunSupabase();
    const keys = sortedKeys(value);
    const desktop =
      suppliedDesktop.state === "value" ? suppliedDesktop.value : undefined;
    const docker =
      suppliedDocker.state === "value" ? suppliedDocker.value : undefined;
    const runtimeIdentity =
      suppliedIdentity.state === "value" ? suppliedIdentity.value : undefined;
    const runSupabase =
      suppliedRunSupabase.state === "value"
        ? suppliedRunSupabase.value
        : undefined;
    const identity = ownedIdentity(runtimeIdentity);
    let dockerKeys: readonly string[] | null = null;
    let suppliedCreateNetwork: CapturedLocalSupabasePropertyRead = {
      state: "missing",
    };
    let suppliedInspectNetwork: CapturedLocalSupabasePropertyRead = {
      state: "missing",
    };
    let suppliedInspectProjectContainers: CapturedLocalSupabasePropertyRead = {
      state: "missing",
    };
    let suppliedRemoveNetwork: CapturedLocalSupabasePropertyRead = {
      state: "missing",
    };
    let suppliedRemoveProjectContainers: CapturedLocalSupabasePropertyRead = {
      state: "missing",
    };
    if (isPropertyContainer(docker)) {
      const readCreateNetwork = captureLocalSupabasePropertyReader(
        docker,
        "createNetwork",
        "read",
        "inherited",
      );
      const readInspectNetwork = captureLocalSupabasePropertyReader(
        docker,
        "inspectNetwork",
        "read",
        "inherited",
      );
      const readInspectProjectContainers = captureLocalSupabasePropertyReader(
        docker,
        "inspectProjectContainers",
        "read",
        "inherited",
      );
      const readRemoveNetwork = captureLocalSupabasePropertyReader(
        docker,
        "removeNetwork",
        "read",
        "inherited",
      );
      const readRemoveProjectContainers = captureLocalSupabasePropertyReader(
        docker,
        "removeProjectContainers",
        "read",
        "inherited",
      );
      suppliedCreateNetwork = readCreateNetwork();
      suppliedInspectNetwork = readInspectNetwork();
      suppliedInspectProjectContainers = readInspectProjectContainers();
      suppliedRemoveNetwork = readRemoveNetwork();
      suppliedRemoveProjectContainers = readRemoveProjectContainers();
      dockerKeys = sortedKeys(docker);
    }
    if (
      !isLocalSupabaseRecordShape(value) ||
      !keysMatch(keys, ["desktop", "docker", "identity", "runSupabase"]) ||
      suppliedDesktop.state !== "value" ||
      suppliedDocker.state !== "value" ||
      suppliedIdentity.state !== "value" ||
      suppliedRunSupabase.state !== "value" ||
      typeof desktop !== "boolean" ||
      !isLocalSupabaseRecordShape(docker) ||
      typeof runSupabase !== "function" ||
      identity === null ||
      !identitiesMatch(identity, expectedIdentity) ||
      !keysMatch(dockerKeys, [
        "createNetwork",
        "inspectNetwork",
        "inspectProjectContainers",
        "removeNetwork",
        "removeProjectContainers",
      ]) ||
      suppliedCreateNetwork.state !== "value" ||
      suppliedInspectNetwork.state !== "value" ||
      suppliedInspectProjectContainers.state !== "value" ||
      suppliedRemoveNetwork.state !== "value" ||
      suppliedRemoveProjectContainers.state !== "value"
    ) {
      return null;
    }
    const createNetwork = suppliedCreateNetwork.value;
    const inspectNetwork = suppliedInspectNetwork.value;
    const inspectProjectContainers = suppliedInspectProjectContainers.value;
    const removeNetwork = suppliedRemoveNetwork.value;
    const removeProjectContainers = suppliedRemoveProjectContainers.value;
    if (
      typeof createNetwork !== "function" ||
      typeof inspectNetwork !== "function" ||
      typeof inspectProjectContainers !== "function" ||
      typeof removeNetwork !== "function" ||
      typeof removeProjectContainers !== "function"
    ) {
      return null;
    }

    const capturedDocker = Object.freeze({
      createNetwork: (): boolean =>
        identityIsCurrent(identity) &&
        exactTrue(() => Reflect.apply(createNetwork, docker, [])),
      inspectNetwork: (): LocalDockerNetworkInspection => {
        if (!identityIsCurrent(identity)) return dockerInspectionFailure;
        try {
          const inspection: unknown = Reflect.apply(inspectNetwork, docker, []);
          sinkRejectedLocalSupabasePromise(inspection);
          return inspection as LocalDockerNetworkInspection;
        } catch (caught) {
          sinkRejectedLocalSupabasePromise(caught);
          return dockerInspectionFailure;
        }
      },
      inspectProjectContainers: (): LocalDockerContainerInspection => {
        if (!identityIsCurrent(identity)) return dockerInspectionFailure;
        try {
          const inspection: unknown = Reflect.apply(
            inspectProjectContainers,
            docker,
            [],
          );
          sinkRejectedLocalSupabasePromise(inspection);
          return inspection as LocalDockerContainerInspection;
        } catch (caught) {
          sinkRejectedLocalSupabasePromise(caught);
          return dockerInspectionFailure;
        }
      },
      removeNetwork: (): boolean =>
        identityIsCurrent(identity) &&
        exactTrue(() => Reflect.apply(removeNetwork, docker, [])),
      removeProjectContainers: (): boolean =>
        identityIsCurrent(identity) &&
        exactTrue(() => Reflect.apply(removeProjectContainers, docker, [])),
    });
    return Object.freeze({
      desktop,
      docker: capturedDocker,
      identity,
      runSupabase: (...arguments_): LocalSupabaseSpawnResult => {
        if (!identityIsCurrent(identity)) return ignoredSpawnFailure;
        try {
          const result: unknown = Reflect.apply(runSupabase, value, arguments_);
          sinkRejectedLocalSupabasePromise(result);
          return result as LocalSupabaseSpawnResult;
        } catch (caught) {
          sinkRejectedLocalSupabasePromise(caught);
          return ignoredSpawnFailure;
        }
      },
    });
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

function captureSession(
  value: unknown,
  expectedIdentity: LocalSupabaseIdentity,
): CapturedPreparation {
  if (!isPropertyContainer(value)) {
    return { failure: "session" };
  }
  const readDispose = captureLocalSupabasePropertyReader(
    value,
    "dispose",
    "read",
    "inherited",
  );
  const readRuntime = captureLocalSupabasePropertyReader(
    value,
    "runtime",
    "read",
    "inherited",
  );
  const suppliedDispose = readDispose();
  const suppliedRuntime = readRuntime();
  const keys = sortedKeys(value);
  const dispose = capturedDispose(value, suppliedDispose);
  try {
    const runtime =
      suppliedRuntime.state === "value"
        ? captureRuntime(suppliedRuntime.value, expectedIdentity)
        : null;
    if (dispose === undefined) return { failure: "cleanup" };
    if (
      !isLocalSupabaseRecordShape(value) ||
      !keysMatch(keys, ["dispose", "runtime"]) ||
      runtime === null
    ) {
      return { dispose, failure: "session" };
    }
    return { session: Object.freeze({ dispose, runtime }) };
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    if (dispose === undefined) return { failure: "cleanup" };
    return { dispose, failure: "session" };
  }
}

function capturePreparation(
  value: unknown,
  expectedIdentity: LocalSupabaseIdentity,
): CapturedPreparation {
  if (!isPropertyContainer(value)) {
    return { failure: "session" };
  }
  const readSession = captureLocalSupabasePropertyReader(
    value,
    "session",
    "read",
    "inherited",
  );
  const readFailure = captureLocalSupabasePropertyReader(
    value,
    "failure",
    "read",
    "inherited",
  );
  const suppliedSession = readSession();
  const captured = captureSession(
    suppliedSession.state === "value" ? suppliedSession.value : undefined,
    expectedIdentity,
  );
  const suppliedFailure = readFailure();
  const keys = sortedKeys(value);

  if (
    isLocalSupabaseRecordShape(value) &&
    keysMatch(keys, ["failure"]) &&
    suppliedSession.state === "missing"
  ) {
    return suppliedFailure.state === "value" &&
      typeof suppliedFailure.value === "string" &&
      sessionFailures.has(suppliedFailure.value as LocalSupabaseSessionFailure)
      ? { failure: suppliedFailure.value as LocalSupabaseSessionFailure }
      : { failure: "session" };
  }
  if (suppliedSession.state === "unavailable") {
    return { failure: "cleanup" };
  }
  if (
    isLocalSupabaseRecordShape(value) &&
    keysMatch(keys, ["session"]) &&
    suppliedFailure.state === "missing"
  ) {
    return captured;
  }
  if (preparationFailed(captured) && captured.failure === "cleanup") {
    return captured;
  }
  const dispose = preparationFailed(captured)
    ? hasOwnLocalSupabaseProperty(captured, "dispose")
      ? captured.dispose
      : undefined
    : captured.session.dispose;
  if (
    suppliedFailure.state === "unavailable" ||
    (suppliedFailure.state === "value" && suppliedFailure.value === "cleanup")
  ) {
    return dispose === undefined
      ? { failure: "cleanup" }
      : { dispose, failure: "cleanup" };
  }
  return dispose === undefined
    ? { failure: "session" }
    : { dispose, failure: "session" };
}

function disposeBounded(dispose: (() => boolean) | undefined): boolean {
  if (dispose === undefined) return true;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (exactTrue(dispose)) return true;
  }
  return false;
}

function captureTopology(value: unknown): LocalSupabaseLifecycleTopology {
  if (!isPropertyContainer(value)) {
    return freezeLocalSupabaseAsyncResult({ failure: "topology" });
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
    if (
      isLocalSupabaseRecordShape(value) &&
      keysMatch(keys, ["failure"]) &&
      suppliedState.state === "missing"
    ) {
      return suppliedFailure.state === "value" &&
        typeof suppliedFailure.value === "string" &&
        topologyFailures.has(
          suppliedFailure.value as "docker" | "identity" | "probe",
        )
        ? freezeLocalSupabaseAsyncResult({
            failure: suppliedFailure.value as "docker" | "identity" | "probe",
          })
        : freezeLocalSupabaseAsyncResult({ failure: "topology" });
    }
    if (
      isLocalSupabaseRecordShape(value) &&
      keysMatch(keys, ["state"]) &&
      suppliedFailure.state === "missing"
    ) {
      const state =
        suppliedState.state === "value" ? suppliedState.value : undefined;
      return state === "absent" || state === "ready" || state === "unsafe"
        ? freezeLocalSupabaseAsyncResult({ state } as const)
        : freezeLocalSupabaseAsyncResult({ failure: "topology" });
    }
    return freezeLocalSupabaseAsyncResult({ failure: "topology" });
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return freezeLocalSupabaseAsyncResult({ failure: "topology" });
  }
}

async function verifiedTopology(
  dependencies: CapturedDependencies,
  runtime: LocalSupabaseTopologyRuntime,
): Promise<LocalSupabaseLifecycleTopology> {
  if (!identityIsCurrent(runtime.identity)) {
    return freezeLocalSupabaseAsyncResult({ failure: "identity" });
  }
  try {
    const suppliedTopology = dependencies.verifyTopology(runtime);
    const observation = await observeLocalSupabaseAsyncValue(suppliedTopology);
    if (observation.state !== "fulfilled") {
      if (observation.state === "rejected") {
        sinkRejectedLocalSupabasePromise(observation.reason);
      }
      return identityIsCurrent(runtime.identity)
        ? freezeLocalSupabaseAsyncResult({ failure: "topology" })
        : freezeLocalSupabaseAsyncResult({ failure: "identity" });
    }
    const topology = captureTopology(observation.value);
    return identityIsCurrent(runtime.identity)
      ? topology
      : freezeLocalSupabaseAsyncResult({ failure: "identity" });
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return identityIsCurrent(runtime.identity)
      ? freezeLocalSupabaseAsyncResult({ failure: "topology" })
      : freezeLocalSupabaseAsyncResult({ failure: "identity" });
  }
}

function readOnlyTopologyRuntime(
  runtime: ActiveLocalSupabaseRuntime,
): LocalSupabaseTopologyRuntime {
  const docker = Object.freeze({
    inspectNetwork: runtime.docker.inspectNetwork,
    inspectProjectContainers: runtime.docker.inspectProjectContainers,
  });
  return Object.freeze({
    desktop: runtime.desktop,
    docker,
    identity: runtime.identity,
  });
}

function shieldCapturedLocalSupabaseResult<Result extends object>(
  value: Result,
  prototype: object | null,
): Result | null {
  try {
    const descriptors = Object.getOwnPropertyDescriptors(value);
    Reflect.deleteProperty(descriptors, "then");
    const shielded = Object.create(prototype) as Result;
    Object.defineProperties(shielded, descriptors);
    return freezeLocalSupabaseAsyncResult(shielded) as Result;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

function captureOperationResult<Result extends object>(
  value: unknown,
): CapturedLocalSupabaseLifecycleResult<
  Result | LocalSupabaseLifecycleResult<never>
> | null {
  if (!isPropertyContainer(value)) {
    return null;
  }
  let cleanupWasReported = false;
  let nestedCleanupWasReported = false;
  try {
    const readCleanup = captureLocalSupabasePropertyReader(value, "cleanup");
    const readResult = captureLocalSupabasePropertyReader(value, "result");
    const suppliedCleanup = readCleanup();
    cleanupWasReported =
      suppliedCleanup.state === "value" && suppliedCleanup.value === true;
    const suppliedResult = readResult();
    const result =
      suppliedResult.state === "value" ? suppliedResult.value : undefined;
    let suppliedResultFailure: CapturedLocalSupabasePropertyRead = {
      state: "missing",
    };
    let suppliedResultThen: CapturedLocalSupabasePropertyRead = {
      state: "missing",
    };
    if (isPropertyContainer(result)) {
      suppliedResultFailure = captureLocalSupabasePropertyReader(
        result,
        "failure",
        "skip",
      )();
      nestedCleanupWasReported =
        suppliedResultFailure.state === "value" &&
        suppliedResultFailure.value === "cleanup";
      suppliedResultThen = captureLocalSupabasePropertyReader(
        result,
        "then",
        "skip",
        "inherited",
      )();
    }
    const keys = sortedKeys(value);
    if (
      !isLocalSupabaseRecordShape(value) ||
      !keysMatch(keys, ["cleanup", "result"]) ||
      suppliedCleanup.state !== "value" ||
      suppliedResult.state !== "value"
    ) {
      return cleanupWasReported || nestedCleanupWasReported
        ? Object.freeze({ cleanup: true, result: failure("cleanup") })
        : null;
    }
    const cleanup = suppliedCleanup.value;
    const prototype =
      isPropertyContainer(result) && !isLocalSupabaseProxy(result)
        ? Object.getPrototypeOf(result)
        : null;
    sinkRejectedLocalSupabasePromise(prototype);
    if (
      typeof cleanup !== "boolean" ||
      !isLocalSupabaseRecordShape(result) ||
      (suppliedResultThen.state !== "missing" &&
        !(
          suppliedResultThen.state === "value" &&
          suppliedResultThen.value === undefined
        )) ||
      (prototype !== Object.prototype && prototype !== null) ||
      !Object.isFrozen(result)
    ) {
      return cleanupWasReported || nestedCleanupWasReported
        ? Object.freeze({ cleanup: true, result: failure("cleanup") })
        : null;
    }
    if (
      suppliedResultFailure.state === "unavailable" ||
      suppliedResultFailure.state === "skipped" ||
      cleanup !==
        (suppliedResultFailure.state === "value" &&
          suppliedResultFailure.value === "cleanup")
    ) {
      return cleanupWasReported || nestedCleanupWasReported
        ? Object.freeze({ cleanup: true, result: failure("cleanup") })
        : null;
    }
    const shieldedResult = shieldCapturedLocalSupabaseResult(
      result as Result,
      prototype,
    );
    return shieldedResult === null
      ? cleanupWasReported || nestedCleanupWasReported
        ? Object.freeze({ cleanup: true, result: failure("cleanup") })
        : null
      : Object.freeze({ cleanup, result: shieldedResult });
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return cleanupWasReported || nestedCleanupWasReported
      ? Object.freeze({ cleanup: true, result: failure("cleanup") })
      : null;
  }
}

function finalizeResult<Result extends object>(
  captured: CapturedLocalSupabaseLifecycleResult<Result>,
  dispose: (() => boolean) | undefined,
  identity: LocalSupabaseIdentity,
): Result | LocalSupabaseLifecycleResult<never> {
  if (!disposeBounded(dispose)) return failure("cleanup");
  if (captured.cleanup) return captured.result;
  return identityIsCurrent(identity) ? captured.result : failure("identity");
}

export async function runLocalSupabaseLifecycleOperation<Result extends object>(
  operation: (context: LocalSupabaseLifecycleContext) => Promise<unknown>,
  captureResult: LocalSupabaseLifecycleResultCapture<Result>,
  suppliedDependencies: LocalSupabaseLifecycleDependencies = systemLocalSupabaseLifecycleDependencies,
  suppliedIdentity: LocalSupabaseIdentity = localSupabaseIdentity,
): Promise<Result | LocalSupabaseLifecycleResult<never>> {
  const identity = ownedIdentity(suppliedIdentity);
  if (identity === null) return failure("identity");
  if (typeof operation !== "function" || typeof captureResult !== "function") {
    return failure("session");
  }
  const dependencies = captureDependencies(suppliedDependencies);
  if (dependencies === null) return failure("session");
  if (!identityIsCurrent(identity)) return failure("identity");

  let suppliedPreparation: unknown;
  try {
    suppliedPreparation = dependencies.prepareSession(identity);
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return failure("session");
  }
  const preparation = capturePreparation(suppliedPreparation, identity);
  if (preparationFailed(preparation)) {
    const result =
      preparation.failure === "cleanup" || identityIsCurrent(identity)
        ? failure(preparation.failure)
        : failure("identity");
    return finalizeResult(
      Object.freeze({
        cleanup: preparation.failure === "cleanup",
        result,
      }),
      hasOwnLocalSupabaseProperty(preparation, "dispose")
        ? preparation.dispose
        : undefined,
      identity,
    );
  }

  if (!identityIsCurrent(identity)) {
    return finalizeResult(
      Object.freeze({ cleanup: false, result: failure("identity") }),
      preparation.session.dispose,
      identity,
    );
  }

  const runtime = preparation.session.runtime;
  const topologyRuntime = readOnlyTopologyRuntime(runtime);
  const context = Object.freeze({
    identityIsCurrent: () => identityIsCurrent(runtime.identity),
    runtime,
    verifyTopology: () => verifiedTopology(dependencies, topologyRuntime),
  });
  let captured: CapturedLocalSupabaseLifecycleResult<
    Result | LocalSupabaseLifecycleResult<never>
  >;
  const receiver = Object.freeze(Object.create(null) as object);
  try {
    const pendingResult: unknown = Reflect.apply(operation, receiver, [
      context,
    ]);
    const observation = await observeLocalSupabaseAsyncValue(pendingResult);
    if (observation.state !== "fulfilled") {
      if (observation.state === "rejected") {
        sinkRejectedLocalSupabasePromise(observation.reason);
      }
      captured = Object.freeze({
        cleanup: true,
        result: failure("cleanup"),
      });
      return finalizeResult(captured, preparation.session.dispose, identity);
    }
    const suppliedResult = observation.value;
    const projected: unknown = Reflect.apply(captureResult, receiver, [
      suppliedResult,
    ]);
    sinkRejectedLocalSupabasePromise(projected);
    captured =
      captureOperationResult<Result>(projected) ??
      Object.freeze({ cleanup: true, result: failure("cleanup") });
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    captured = Object.freeze({
      cleanup: true,
      result: failure("cleanup"),
    });
  }
  return finalizeResult(captured, preparation.session.dispose, identity);
}
