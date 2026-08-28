import type { SpawnSyncOptionsWithStringEncoding } from "node:child_process";

import {
  createLocalDockerContainerInventory,
  type LocalDockerContainerCommand,
  type LocalDockerContainerDependencies,
  type PreparedLocalDockerContainerInventory,
} from "./local-docker-containers.js";
import type { LocalDockerSpawnResult } from "./local-docker.js";
import {
  resolveLocalSupabaseIdentity,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";

const dockerMutationTimeoutMilliseconds = 30_000;
const fullDockerIdPattern = /^[a-f0-9]{64}$/u;
const fixedLifecycleFailureMessage =
  "The local Docker container lifecycle is unavailable.";

export interface PreparedLocalDockerContainerLifecycle extends PreparedLocalDockerContainerInventory {
  readonly removeProjectContainers: () => boolean;
}

export interface LocalDockerContainerLifecycleDependencies extends LocalDockerContainerDependencies {
  readonly quiet: LocalDockerContainerCommand;
}

function identityMatchesResolved(identity: LocalSupabaseIdentity): boolean {
  try {
    const resolved = resolveLocalSupabaseIdentity(identity.workdir);
    return (
      identity.networkId === resolved.networkId &&
      identity.projectId === resolved.projectId &&
      identity.workdir === resolved.workdir
    );
  } catch {
    return false;
  }
}

function ownedIdentity(identity: LocalSupabaseIdentity): LocalSupabaseIdentity {
  const copied = Object.freeze({
    networkId: identity.networkId,
    projectId: identity.projectId,
    workdir: identity.workdir,
  });
  if (!identityMatchesResolved(copied)) {
    throw new Error(fixedLifecycleFailureMessage);
  }
  return copied;
}

export function createLocalDockerContainerLifecycle(
  identity: LocalSupabaseIdentity,
  dependencies: LocalDockerContainerLifecycleDependencies,
): PreparedLocalDockerContainerLifecycle {
  try {
    const owned = ownedIdentity(identity);
    const captured = dependencies.captured;
    const quiet = dependencies.quiet;
    if (
      typeof captured !== "function" ||
      typeof quiet !== "function" ||
      !identityMatchesResolved(owned)
    ) {
      throw new Error("invalid commands");
    }

    const inventory = createLocalDockerContainerInventory(owned, { captured });
    if (!identityMatchesResolved(owned)) {
      throw new Error("invalid identity");
    }
    const commandReceiver = Object.freeze(Object.create(null) as object);
    const runQuiet = (arguments_: readonly string[]): boolean => {
      try {
        const result = Reflect.apply(quiet, commandReceiver, [
          arguments_,
          {
            encoding: "utf8",
            killSignal: "SIGKILL",
            shell: false,
            stdio: ["ignore", "ignore", "ignore"],
            timeout: dockerMutationTimeoutMilliseconds,
          } satisfies SpawnSyncOptionsWithStringEncoding,
        ]) as LocalDockerSpawnResult;
        const error = result.error;
        const signal = result.signal;
        const status = result.status;
        return error === undefined && signal === null && status === 0;
      } catch {
        return false;
      }
    };

    const removeProjectContainers = (): boolean => {
      if (!identityMatchesResolved(owned)) return false;
      const current = inventory.inspectProjectContainers();
      if ("failure" in current) return false;
      if (!("containers" in current)) return current.state === "absent";
      const ids = current.containers.map(({ id }) => id).sort();
      if (
        ids.length === 0 ||
        new Set(ids).size !== ids.length ||
        ids.some((id) => !fullDockerIdPattern.test(id)) ||
        !identityMatchesResolved(owned)
      ) {
        return false;
      }

      runQuiet(["container", "stop", "--timeout", "10", ...ids]);
      if (!identityMatchesResolved(owned)) return false;
      // The local stop contract preserves volumes; their lifecycle is separate.
      runQuiet(["container", "rm", "--force", ...ids]);
      if (!identityMatchesResolved(owned)) return false;

      const verified = inventory.inspectProjectContainers();
      return "state" in verified && verified.state === "absent";
    };

    return Object.freeze({
      inspectProjectContainers: inventory.inspectProjectContainers,
      removeProjectContainers,
    });
  } catch {
    throw new Error(fixedLifecycleFailureMessage);
  }
}
