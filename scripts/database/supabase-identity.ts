import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { platform, tmpdir } from "node:os";
import path from "node:path";

import { repositoryRoot } from "./supabase-cli.js";

export const localSupabaseProjectIdBase = "provena-os";

const projectIdentityNamespace = "provena-os:local-supabase-worktree:v1\0";
const projectIdentityHashLength = 29;
const projectIdPattern = /^provena-os-[0-9a-f]{29}$/u;
const hostedProjectReferencePattern = /^[a-z]{20}$/u;
const networkNamePrefix = "supabase_network_";
const longestSupabaseServiceNamePrefix = "supabase_edge_runtime_";
const isolatedHomePrefix = "provena-os-supabase-cli-";

export interface LocalSupabaseIdentity {
  readonly networkId: string;
  readonly projectId: string;
  readonly workdir: string;
}

export interface IsolatedSupabaseHome {
  readonly directory: string;
  readonly dispose: () => boolean;
}

function isSafeRepositoryMarker(
  workdir: string,
  relativePath: string,
): boolean {
  const marker = path.join(workdir, relativePath);
  const stats = lstatSync(marker);
  return (
    stats.isFile() &&
    !stats.isSymbolicLink() &&
    realpathSync.native(marker) === marker
  );
}

export function deriveLocalSupabaseProjectId(
  canonicalWorktreeIdentity: string,
): string {
  if (
    canonicalWorktreeIdentity.length === 0 ||
    canonicalWorktreeIdentity.includes("\0")
  ) {
    throw new Error("The local Supabase worktree identity is unavailable.");
  }
  const digest = createHash("sha256")
    .update(projectIdentityNamespace)
    .update(canonicalWorktreeIdentity)
    .digest("hex")
    .slice(0, projectIdentityHashLength);
  const projectId = `${localSupabaseProjectIdBase}-${digest}`;
  if (
    projectId.length !== 40 ||
    !projectIdPattern.test(projectId) ||
    hostedProjectReferencePattern.test(projectId)
  ) {
    throw new Error("The local Supabase worktree identity is unavailable.");
  }
  return projectId;
}

export function resolveLocalSupabaseIdentity(
  worktreeRoot: string = repositoryRoot,
): LocalSupabaseIdentity {
  try {
    if (!path.isAbsolute(worktreeRoot)) throw new Error("relative root");
    const workdir = realpathSync.native(worktreeRoot);
    if (
      !path.isAbsolute(workdir) ||
      path.normalize(workdir) !== workdir ||
      !lstatSync(workdir).isDirectory() ||
      !isSafeRepositoryMarker(workdir, "package.json") ||
      !isSafeRepositoryMarker(workdir, path.join("supabase", "config.toml"))
    ) {
      throw new Error("invalid repository root");
    }

    const projectId = deriveLocalSupabaseProjectId(workdir);
    const networkId = `${networkNamePrefix}${projectId}`;
    if (
      networkId.length !== 57 ||
      `${longestSupabaseServiceNamePrefix}${projectId}`.length > 63
    ) {
      throw new Error("invalid resource name");
    }
    return Object.freeze({ networkId, projectId, workdir });
  } catch {
    throw new Error("The local Supabase worktree identity is unavailable.");
  }
}

export const localSupabaseIdentity = resolveLocalSupabaseIdentity();
export const localSupabaseNetwork = localSupabaseIdentity.networkId;

export function isolatedSupabaseHomeIsFresh(directory: string): boolean {
  try {
    if (
      directory.trim() !== directory ||
      !path.isAbsolute(directory) ||
      path.normalize(directory) !== directory
    ) {
      return false;
    }
    const stats = lstatSync(directory);
    return (
      stats.isDirectory() &&
      !stats.isSymbolicLink() &&
      realpathSync.native(directory) === directory &&
      (platform() === "win32" || (stats.mode & 0o077) === 0) &&
      readdirSync(directory).length === 0
    );
  } catch {
    return false;
  }
}

function removeCreatedHome(directory: string, tempRoot: string): boolean {
  try {
    const basename = path.basename(directory);
    if (
      path.dirname(directory) !== tempRoot ||
      !basename.startsWith(isolatedHomePrefix) ||
      basename.length <= isolatedHomePrefix.length
    ) {
      return false;
    }
    rmSync(directory, { force: true, maxRetries: 2, recursive: true });
    return !existsSync(directory);
  } catch {
    return false;
  }
}

export function createIsolatedSupabaseHome(): IsolatedSupabaseHome {
  let directory: string | undefined;
  let tempRoot: string | undefined;
  try {
    tempRoot = realpathSync.native(tmpdir());
    if (
      tempRoot.trim() !== tempRoot ||
      !path.isAbsolute(tempRoot) ||
      path.normalize(tempRoot) !== tempRoot ||
      !lstatSync(tempRoot).isDirectory()
    ) {
      throw new Error("invalid temporary root");
    }
    directory = mkdtempSync(path.join(tempRoot, isolatedHomePrefix));
    chmodSync(directory, 0o700);
    directory = realpathSync.native(directory);
    if (!isolatedSupabaseHomeIsFresh(directory)) {
      throw new Error("invalid isolated home");
    }
  } catch {
    if (directory !== undefined && tempRoot !== undefined) {
      removeCreatedHome(directory, tempRoot);
    }
    throw new Error("The isolated Supabase home is unavailable.");
  }

  let disposed = false;
  return Object.freeze({
    directory,
    dispose: () => {
      if (disposed) return true;
      const removed = removeCreatedHome(directory, tempRoot);
      if (removed) disposed = true;
      return removed;
    },
  });
}
