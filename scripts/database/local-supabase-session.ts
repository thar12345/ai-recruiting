import type { LocalDockerContainerInspection } from "./local-docker-containers.js";
import type { LocalDockerNetworkInspection } from "./local-docker-network.js";
import {
  acquireLocalSupabaseLifecycleLock,
  type LocalSupabaseLifecycleLockAcquisition,
} from "./local-supabase-lock.js";
import {
  localSupabaseIdentity,
  resolveLocalSupabaseIdentity,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";
import {
  prepareLocalSupabaseRuntime,
  systemLocalSupabaseRuntimeDependencies,
  type LocalSupabaseRuntimeFailure,
  type LocalSupabaseRuntimePreparation,
  type LocalSupabaseSpawnResult,
  type PreparedLocalSupabaseRuntime,
} from "./supabase-runtime.js";

const runtimeFailures = new Set<LocalSupabaseRuntimeFailure>([
  "docker",
  "environment",
  "executable",
  "home",
  "identity",
]);
const fixedInactiveSessionMessage = "The local Supabase session is inactive.";
const dockerFailure = Object.freeze({ failure: "docker" as const });

export type LocalSupabaseSessionFailure =
  LocalSupabaseRuntimeFailure | "busy" | "cleanup" | "lock" | "session";

export type ActiveLocalSupabaseRuntime = Omit<
  PreparedLocalSupabaseRuntime,
  "dispose"
>;

export interface PreparedLocalSupabaseSession {
  readonly dispose: () => boolean;
  readonly runtime: ActiveLocalSupabaseRuntime;
}

export type LocalSupabaseSessionPreparation =
  | { readonly failure: LocalSupabaseSessionFailure }
  | { readonly session: PreparedLocalSupabaseSession };

export interface LocalSupabaseSessionDependencies {
  readonly acquireLock: (
    identity: LocalSupabaseIdentity,
  ) => LocalSupabaseLifecycleLockAcquisition;
  readonly prepareRuntime: (
    identity: LocalSupabaseIdentity,
  ) => LocalSupabaseRuntimePreparation;
}

interface HeldLockCapability {
  readonly release: () => boolean;
}

interface CapturedRuntimeCapability {
  readonly dispose: () => boolean;
  readonly runtime: ActiveLocalSupabaseRuntime;
}

type RuntimeCapture =
  | { readonly capability: CapturedRuntimeCapability }
  | {
      readonly dispose?: () => boolean;
      readonly failure: "session";
    };

const systemDependencies = Object.freeze({
  acquireLock: (identity: LocalSupabaseIdentity) =>
    acquireLocalSupabaseLifecycleLock(identity),
  prepareRuntime: (identity: LocalSupabaseIdentity) =>
    prepareLocalSupabaseRuntime(
      systemLocalSupabaseRuntimeDependencies,
      identity,
    ),
} satisfies LocalSupabaseSessionDependencies);

function failure(
  value: LocalSupabaseSessionFailure,
): LocalSupabaseSessionPreparation {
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

function ownedIdentity(
  value: LocalSupabaseIdentity,
): LocalSupabaseIdentity | null {
  try {
    const identity = Object.freeze({
      networkId: value.networkId,
      projectId: value.projectId,
      workdir: value.workdir,
    });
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

function identityMatches(
  candidate: LocalSupabaseIdentity,
  expected: LocalSupabaseIdentity,
): boolean {
  try {
    const copied = ownedIdentity(candidate);
    return (
      copied !== null &&
      copied.networkId === expected.networkId &&
      copied.projectId === expected.projectId &&
      copied.workdir === expected.workdir
    );
  } catch {
    return false;
  }
}

function exactTrue(operation: () => unknown): boolean {
  try {
    return operation() === true;
  } catch {
    return false;
  }
}

function inactiveSpawnResult(): LocalSupabaseSpawnResult {
  return Object.freeze({
    error: new Error(fixedInactiveSessionMessage),
    signal: null,
    status: null,
    stdout: null,
  });
}

function captureLock(value: unknown):
  | { readonly failure: "busy" | "lock" }
  | {
      readonly failure: "malformed";
      readonly release?: () => boolean;
    }
  | { readonly lock: HeldLockCapability }
  | null {
  if (typeof value !== "object" || value === null) return null;
  try {
    const keys = sortedKeys(value);
    if (keysMatch(keys, ["failure"])) {
      const lockFailure = (value as { readonly failure?: unknown }).failure;
      return lockFailure === "busy" || lockFailure === "lock"
        ? { failure: lockFailure }
        : null;
    }
    const lock = (value as { readonly lock?: unknown }).lock;
    if (typeof lock !== "object" || lock === null) return null;
    const lockKeys = sortedKeys(lock);
    const release = (lock as { readonly release?: unknown }).release;
    if (typeof release !== "function") return null;
    const capturedRelease = () =>
      exactTrue(() => Reflect.apply(release, lock, []));
    return keysMatch(keys, ["lock"]) && keysMatch(lockKeys, ["release"])
      ? { lock: Object.freeze({ release: capturedRelease }) }
      : { failure: "malformed", release: capturedRelease };
  } catch {
    return null;
  }
}

function captureRuntimeFailure(
  value: unknown,
): LocalSupabaseRuntimeFailure | null {
  try {
    return typeof value === "string" &&
      runtimeFailures.has(value as LocalSupabaseRuntimeFailure)
      ? (value as LocalSupabaseRuntimeFailure)
      : null;
  } catch {
    return null;
  }
}

function captureRuntime(
  value: unknown,
  identity: LocalSupabaseIdentity,
  beginOperation: () => boolean,
  endOperation: () => void,
): RuntimeCapture {
  if (typeof value !== "object" || value === null) {
    return { failure: "session" };
  }
  let dispose: unknown;
  try {
    dispose = (value as PreparedLocalSupabaseRuntime).dispose;
  } catch {
    return { failure: "session" };
  }
  const capturedDispose =
    typeof dispose === "function"
      ? () => exactTrue(() => Reflect.apply(dispose, value, []))
      : undefined;
  if (capturedDispose === undefined) return { failure: "session" };

  try {
    const desktop = (value as PreparedLocalSupabaseRuntime).desktop;
    const docker = (value as PreparedLocalSupabaseRuntime).docker;
    const runtimeIdentity = (value as PreparedLocalSupabaseRuntime).identity;
    const runSupabase = (value as PreparedLocalSupabaseRuntime).runSupabase;
    if (
      typeof desktop !== "boolean" ||
      typeof docker !== "object" ||
      docker === null ||
      typeof runSupabase !== "function" ||
      !identityMatches(runtimeIdentity, identity)
    ) {
      return { dispose: capturedDispose, failure: "session" };
    }
    const createNetwork = docker.createNetwork;
    const inspectNetwork = docker.inspectNetwork;
    const inspectProjectContainers = docker.inspectProjectContainers;
    const removeNetwork = docker.removeNetwork;
    const removeProjectContainers = docker.removeProjectContainers;
    if (
      typeof createNetwork !== "function" ||
      typeof inspectNetwork !== "function" ||
      typeof inspectProjectContainers !== "function" ||
      typeof removeNetwork !== "function" ||
      typeof removeProjectContainers !== "function"
    ) {
      return { dispose: capturedDispose, failure: "session" };
    }

    const activeDocker = Object.freeze({
      createNetwork: (): boolean => {
        if (!beginOperation()) return false;
        try {
          return exactTrue(() => Reflect.apply(createNetwork, docker, []));
        } finally {
          endOperation();
        }
      },
      inspectNetwork: (): LocalDockerNetworkInspection => {
        if (!beginOperation()) return dockerFailure;
        try {
          return Reflect.apply(
            inspectNetwork,
            docker,
            [],
          ) as LocalDockerNetworkInspection;
        } catch {
          return dockerFailure;
        } finally {
          endOperation();
        }
      },
      inspectProjectContainers: (): LocalDockerContainerInspection => {
        if (!beginOperation()) return dockerFailure;
        try {
          return Reflect.apply(
            inspectProjectContainers,
            docker,
            [],
          ) as LocalDockerContainerInspection;
        } catch {
          return dockerFailure;
        } finally {
          endOperation();
        }
      },
      removeNetwork: (): boolean => {
        if (!beginOperation()) return false;
        try {
          return exactTrue(() => Reflect.apply(removeNetwork, docker, []));
        } finally {
          endOperation();
        }
      },
      removeProjectContainers: (): boolean => {
        if (!beginOperation()) return false;
        try {
          return exactTrue(() =>
            Reflect.apply(removeProjectContainers, docker, []),
          );
        } finally {
          endOperation();
        }
      },
    });
    const runtime = Object.freeze({
      desktop,
      docker: activeDocker,
      identity,
      runSupabase: (
        ...arguments_: Parameters<PreparedLocalSupabaseRuntime["runSupabase"]>
      ): LocalSupabaseSpawnResult => {
        if (!beginOperation()) return inactiveSpawnResult();
        try {
          return Reflect.apply(
            runSupabase,
            value,
            arguments_,
          ) as LocalSupabaseSpawnResult;
        } catch {
          return inactiveSpawnResult();
        } finally {
          endOperation();
        }
      },
    } satisfies ActiveLocalSupabaseRuntime);
    return {
      capability: Object.freeze({
        dispose: capturedDispose,
        runtime,
      }),
    };
  } catch {
    return { dispose: capturedDispose, failure: "session" };
  }
}

function captureRuntimePreparation(
  value: unknown,
  identity: LocalSupabaseIdentity,
  beginOperation: () => boolean,
  endOperation: () => void,
):
  | {
      readonly dispose?: () => boolean;
      readonly failure: LocalSupabaseRuntimeFailure | "session";
    }
  | {
      readonly runtime: RuntimeCapture;
    } {
  if (typeof value !== "object" || value === null) {
    return { failure: "session" };
  }
  try {
    const keys = sortedKeys(value);
    if (keys === null) return { failure: "session" };
    if (keysMatch(keys, ["failure"])) {
      const runtimeFailure = captureRuntimeFailure(
        (value as { readonly failure?: unknown }).failure,
      );
      return { failure: runtimeFailure ?? "session" };
    }
    const runtimeValue = (value as { readonly runtime?: unknown }).runtime;
    const runtime = captureRuntime(
      runtimeValue,
      identity,
      beginOperation,
      endOperation,
    );
    if (keysMatch(keys, ["runtime"])) return { runtime };
    const dispose =
      "capability" in runtime
        ? runtime.capability.dispose
        : "dispose" in runtime
          ? runtime.dispose
          : undefined;
    return dispose === undefined
      ? { failure: "session" }
      : { dispose, failure: "session" };
  } catch {
    return { failure: "session" };
  }
}

function cleanupFailedPreparation(
  disposeRuntime: (() => boolean) | undefined,
  releaseLock: () => boolean,
): boolean {
  let runtimeDisposed = disposeRuntime === undefined;
  for (let attempt = 0; !runtimeDisposed && attempt < 2; attempt += 1) {
    runtimeDisposed = exactTrue(disposeRuntime!);
  }
  let lockReleased = false;
  for (let attempt = 0; !lockReleased && attempt < 2; attempt += 1) {
    lockReleased = exactTrue(releaseLock);
  }
  return runtimeDisposed && lockReleased;
}

function failureAfterCleanup(
  primary: LocalSupabaseSessionFailure,
  identity: LocalSupabaseIdentity,
  disposeRuntime: (() => boolean) | undefined,
  releaseLock: () => boolean,
): LocalSupabaseSessionPreparation {
  if (!cleanupFailedPreparation(disposeRuntime, releaseLock)) {
    return failure("cleanup");
  }
  return failure(identityMatches(identity, identity) ? primary : "identity");
}

export function prepareLocalSupabaseSession(
  suppliedDependencies: LocalSupabaseSessionDependencies = systemDependencies,
  suppliedIdentity: LocalSupabaseIdentity = localSupabaseIdentity,
): LocalSupabaseSessionPreparation {
  try {
    const identity = ownedIdentity(suppliedIdentity);
    if (identity === null) return failure("identity");

    let acquireLock: unknown;
    let prepareRuntime: unknown;
    try {
      acquireLock = suppliedDependencies.acquireLock;
      prepareRuntime = suppliedDependencies.prepareRuntime;
    } catch {
      return failure(
        identityMatches(identity, identity) ? "session" : "identity",
      );
    }
    if (!identityMatches(identity, identity)) return failure("identity");
    if (
      typeof acquireLock !== "function" ||
      typeof prepareRuntime !== "function"
    )
      return failure("session");
    const receiver = Object.freeze(Object.create(null) as object);
    let acquisition: unknown;
    try {
      acquisition = Reflect.apply(acquireLock, receiver, [identity]);
    } catch {
      return failure(identityMatches(identity, identity) ? "lock" : "identity");
    }
    const capturedLock = captureLock(acquisition);
    if (capturedLock === null) {
      return failure(identityMatches(identity, identity) ? "lock" : "identity");
    }
    if ("failure" in capturedLock) {
      if (capturedLock.failure !== "malformed") {
        return failure(
          identityMatches(identity, identity)
            ? capturedLock.failure
            : "identity",
        );
      }
      return capturedLock.release === undefined
        ? failure("cleanup")
        : failureAfterCleanup(
            "lock",
            identity,
            undefined,
            capturedLock.release,
          );
    }

    const releaseLock = capturedLock.lock.release;
    if (!identityMatches(identity, identity)) {
      return failureAfterCleanup("identity", identity, undefined, releaseLock);
    }

    let preparation: unknown;
    try {
      preparation = Reflect.apply(prepareRuntime, receiver, [identity]);
    } catch {
      return failureAfterCleanup("session", identity, undefined, releaseLock);
    }
    let active = true;
    let operationInProgress = false;
    const beginOperation = (): boolean => {
      if (!active || operationInProgress) return false;
      operationInProgress = true;
      return true;
    };
    const endOperation = (): void => {
      operationInProgress = false;
    };
    const capturedPreparation = captureRuntimePreparation(
      preparation,
      identity,
      beginOperation,
      endOperation,
    );
    if ("failure" in capturedPreparation) {
      return failureAfterCleanup(
        capturedPreparation.failure,
        identity,
        capturedPreparation.dispose,
        releaseLock,
      );
    }
    const runtimeCapture = capturedPreparation.runtime;
    if ("failure" in runtimeCapture || !identityMatches(identity, identity)) {
      active = false;
      const disposeRuntime =
        "dispose" in runtimeCapture ? runtimeCapture.dispose : undefined;
      return failureAfterCleanup(
        "session",
        identity,
        disposeRuntime,
        releaseLock,
      );
    }

    const runtimeCapability = runtimeCapture.capability;
    let runtimeDisposed = false;
    let lockReleased = false;
    let disposing = false;
    const dispose = (): boolean => {
      if (runtimeDisposed && lockReleased) return true;
      if (disposing || operationInProgress) return false;
      disposing = true;
      active = false;
      try {
        if (!runtimeDisposed) {
          runtimeDisposed = exactTrue(runtimeCapability.dispose);
        }
        if (!lockReleased) lockReleased = exactTrue(releaseLock);
        return runtimeDisposed && lockReleased;
      } finally {
        disposing = false;
      }
    };
    const session = Object.freeze({
      dispose,
      runtime: runtimeCapability.runtime,
    });
    return Object.freeze({ session });
  } catch {
    return failure("session");
  }
}
