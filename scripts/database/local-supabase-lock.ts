import {
  closeSync,
  constants as fileSystemConstants,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  type Stats,
} from "node:fs";
import { platform, userInfo } from "node:os";
import path from "node:path";
import { DatabaseSync, type DatabaseSyncOptions } from "node:sqlite";

import {
  resolveLocalSupabaseIdentity,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";

const lockRootName = ".provena-os-local-supabase-locks-v1";
const projectIdPattern = /^provena-os-[a-f0-9]{29}$/u;
const sqliteBusyErrorCode = 5;
const acquireStatement = "BEGIN EXCLUSIVE";
const lockDatabaseOptions = Object.freeze({
  allowExtension: false,
  enableDoubleQuotedStringLiterals: false,
  enableForeignKeyConstraints: false,
  open: true,
  readOnly: false,
  readBigInts: false,
  returnArrays: true,
  timeout: 0,
} satisfies DatabaseSyncOptions);
const busyFailure = Object.freeze({ failure: "busy" as const });
const lockFailure = Object.freeze({ failure: "lock" as const });

export interface LocalSupabaseLockDatabase {
  readonly close: () => void;
  readonly enableDefensive: (active: boolean) => void;
  readonly exec: (statement: string) => void;
  readonly location: (databaseName?: string) => string | null;
}

export type LocalSupabaseLockDatabaseFactory = (
  filePath: string,
  options: DatabaseSyncOptions,
) => LocalSupabaseLockDatabase;

export interface LocalSupabaseLifecycleLockDependencies {
  readonly accountDirectory: string;
  readonly currentUid: number | null;
  readonly openDatabase: LocalSupabaseLockDatabaseFactory;
}

export interface HeldLocalSupabaseLifecycleLock {
  readonly release: () => boolean;
}

export type LocalSupabaseLifecycleLockAcquisition =
  | { readonly failure: "busy" | "lock" }
  | { readonly lock: HeldLocalSupabaseLifecycleLock };

interface PreparedDatabase {
  readonly close: () => void;
  readonly exec: (statement: string) => void;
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

function ownedIdentity(
  identity: LocalSupabaseIdentity,
): LocalSupabaseIdentity | null {
  try {
    const copied = Object.freeze({
      networkId: identity.networkId,
      projectId: identity.projectId,
      workdir: identity.workdir,
    });
    return identityMatchesResolved(copied) &&
      projectIdPattern.test(copied.projectId)
      ? copied
      : null;
  } catch {
    return null;
  }
}

function identityMatchesAccount(
  identity: LocalSupabaseIdentity,
  currentUid: number | null,
): boolean {
  try {
    return (
      identityMatchesResolved(identity) &&
      (currentUid === null || lstatSync(identity.workdir).uid === currentUid)
    );
  } catch {
    return false;
  }
}

function systemDependencies(): LocalSupabaseLifecycleLockDependencies {
  const information = userInfo();
  const windows = platform() === "win32";
  return {
    accountDirectory: realpathSync.native(information.homedir),
    currentUid: windows ? null : information.uid,
    openDatabase: (filePath, options) => new DatabaseSync(filePath, options),
  };
}

function exactErrno(error: unknown, code: string): boolean {
  try {
    return (
      typeof error === "object" &&
      error !== null &&
      (error as NodeJS.ErrnoException).code === code
    );
  } catch {
    return false;
  }
}

function posixMetadataMatches(
  metadata: Stats,
  currentUid: number | null,
  mode: number,
): boolean {
  return (
    currentUid === null ||
    (metadata.uid === currentUid && (metadata.mode & 0o777) === mode)
  );
}

function canonicalDirectory(value: string): string | null {
  try {
    if (!path.isAbsolute(value) || path.resolve(value) !== value) return null;
    const metadata = lstatSync(value);
    return metadata.isDirectory() &&
      !metadata.isSymbolicLink() &&
      realpathSync.native(value) === value
      ? value
      : null;
  } catch {
    return null;
  }
}

function prepareLockRoot(
  accountDirectory: string,
  currentUid: number | null,
): string | null {
  const canonicalAccountDirectory = canonicalDirectory(accountDirectory);
  if (
    canonicalAccountDirectory === null ||
    (currentUid !== null &&
      (!Number.isSafeInteger(currentUid) || currentUid < 0))
  ) {
    return null;
  }
  try {
    if (
      currentUid !== null &&
      lstatSync(canonicalAccountDirectory).uid !== currentUid
    ) {
      return null;
    }
  } catch {
    return null;
  }
  const lockRoot = path.join(canonicalAccountDirectory, lockRootName);
  if (path.dirname(lockRoot) !== canonicalAccountDirectory) return null;
  try {
    mkdirSync(lockRoot, { mode: 0o700, recursive: false });
  } catch (error) {
    if (!exactErrno(error, "EEXIST")) return null;
  }
  try {
    const metadata = lstatSync(lockRoot);
    return metadata.isDirectory() &&
      !metadata.isSymbolicLink() &&
      posixMetadataMatches(metadata, currentUid, 0o700) &&
      realpathSync.native(lockRoot) === lockRoot
      ? lockRoot
      : null;
  } catch {
    return null;
  }
}

function prepareLockFile(
  lockRoot: string,
  projectId: string,
  currentUid: number | null,
): string | null {
  const lockFile = path.join(lockRoot, `${projectId}.sqlite`);
  if (path.dirname(lockFile) !== lockRoot) return null;
  let descriptor: number | undefined;
  try {
    const noFollow =
      currentUid === null || typeof fileSystemConstants.O_NOFOLLOW !== "number"
        ? 0
        : fileSystemConstants.O_NOFOLLOW;
    descriptor = openSync(
      lockFile,
      fileSystemConstants.O_CREAT |
        fileSystemConstants.O_EXCL |
        fileSystemConstants.O_WRONLY |
        noFollow,
      0o600,
    );
  } catch (error) {
    if (!exactErrno(error, "EEXIST")) return null;
  } finally {
    if (descriptor !== undefined) {
      try {
        closeSync(descriptor);
      } catch {
        return null;
      }
    }
  }
  try {
    const metadata = lstatSync(lockFile);
    return metadata.isFile() &&
      !metadata.isSymbolicLink() &&
      metadata.nlink === 1 &&
      metadata.size === 0 &&
      posixMetadataMatches(metadata, currentUid, 0o600) &&
      realpathSync.native(lockFile) === lockFile
      ? lockFile
      : null;
  } catch {
    return null;
  }
}

function prepareDatabase(
  value: unknown,
  lockFile: string,
): PreparedDatabase | null {
  if (typeof value !== "object" || value === null) return null;
  let close: unknown;
  try {
    close = (value as LocalSupabaseLockDatabase).close;
  } catch {
    return null;
  }
  if (typeof close !== "function") return null;
  const preparedClose = () => Reflect.apply(close, value, []) as void;
  try {
    const enableDefensive = (value as LocalSupabaseLockDatabase)
      .enableDefensive;
    const exec = (value as LocalSupabaseLockDatabase).exec;
    const location = (value as LocalSupabaseLockDatabase).location;
    if (
      typeof enableDefensive !== "function" ||
      typeof exec !== "function" ||
      typeof location !== "function" ||
      Reflect.apply(location, value, ["main"]) !== lockFile
    ) {
      try {
        preparedClose();
      } catch {
        // No transaction has been acquired, so there is no trusted lock to release.
      }
      return null;
    }
    Reflect.apply(enableDefensive, value, [true]);
    return {
      close: preparedClose,
      exec: (statement) => Reflect.apply(exec, value, [statement]) as void,
    };
  } catch {
    try {
      preparedClose();
    } catch {
      // No transaction has been acquired, so there is no trusted lock to release.
    }
    return null;
  }
}

function sqliteFailure(error: unknown): "busy" | "lock" {
  try {
    if (typeof error !== "object" || error === null) return "lock";
    const code = (error as { readonly code?: unknown }).code;
    const errorCode = (error as { readonly errcode?: unknown }).errcode;
    return code === "ERR_SQLITE_ERROR" && errorCode === sqliteBusyErrorCode
      ? "busy"
      : "lock";
  } catch {
    return "lock";
  }
}

function closeDatabase(database: PreparedDatabase): boolean {
  try {
    database.close();
    return true;
  } catch {
    return false;
  }
}

export function acquireLocalSupabaseLifecycleLock(
  identity: LocalSupabaseIdentity,
  suppliedDependencies?: LocalSupabaseLifecycleLockDependencies,
): LocalSupabaseLifecycleLockAcquisition {
  try {
    const owned = ownedIdentity(identity);
    if (owned === null) return lockFailure;
    const dependencies = suppliedDependencies ?? systemDependencies();
    const accountDirectory = dependencies.accountDirectory;
    const currentUid = dependencies.currentUid;
    const openDatabase = dependencies.openDatabase;
    if (
      typeof accountDirectory !== "string" ||
      !(currentUid === null || typeof currentUid === "number") ||
      typeof openDatabase !== "function" ||
      !identityMatchesAccount(owned, currentUid)
    ) {
      return lockFailure;
    }
    const lockRoot = prepareLockRoot(accountDirectory, currentUid);
    if (lockRoot === null || !identityMatchesAccount(owned, currentUid)) {
      return lockFailure;
    }
    const lockFile = prepareLockFile(lockRoot, owned.projectId, currentUid);
    if (lockFile === null || !identityMatchesAccount(owned, currentUid)) {
      return lockFailure;
    }

    const dependencyReceiver = Object.freeze(Object.create(null) as object);
    let databaseValue: unknown;
    try {
      databaseValue = Reflect.apply(openDatabase, dependencyReceiver, [
        lockFile,
        lockDatabaseOptions,
      ]) as LocalSupabaseLockDatabase;
    } catch {
      return lockFailure;
    }
    const database = prepareDatabase(databaseValue, lockFile);
    if (database === null) return lockFailure;
    if (!identityMatchesAccount(owned, currentUid)) {
      closeDatabase(database);
      return lockFailure;
    }

    try {
      database.exec(acquireStatement);
    } catch (error) {
      const failure = sqliteFailure(error);
      return closeDatabase(database) && failure === "busy"
        ? busyFailure
        : lockFailure;
    }
    if (!identityMatchesAccount(owned, currentUid)) {
      closeDatabase(database);
      return lockFailure;
    }

    let closed = false;
    let releaseIntegrity = true;
    let releaseOutcome = false;
    const release = (): boolean => {
      if (closed) return releaseOutcome;
      releaseIntegrity =
        releaseIntegrity && identityMatchesAccount(owned, currentUid);
      if (!closeDatabase(database)) return false;
      closed = true;
      releaseOutcome = releaseIntegrity;
      return releaseOutcome;
    };
    const lock = Object.freeze({ release });
    return Object.freeze({ lock });
  } catch {
    return lockFailure;
  }
}
