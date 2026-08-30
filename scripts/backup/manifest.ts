import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

export interface BackupFileRecord {
  readonly bytes: number;
  readonly path: string;
  readonly sha256: string;
}

export interface BackupStorageObject {
  readonly archivePath: string;
  readonly bytes: number;
  readonly etag: string;
  readonly key: string;
  readonly sha256: string;
}

export interface BackupStorageBucket {
  readonly disposition: "excluded" | "exported";
  readonly name: string;
  readonly objects: readonly BackupStorageObject[];
}

export interface ProductionBackupManifest {
  readonly appVersion: string;
  readonly backupId: string;
  readonly createdAt: string;
  readonly database: {
    readonly archivePath: "database/app-data.dump";
    readonly boundAuthUserIdsPath: "database/bound-auth-user-ids.json";
    readonly excludedTables: readonly string[];
    readonly exportedTables: readonly string[];
  };
  readonly files: readonly BackupFileRecord[];
  readonly formatVersion: 2;
  readonly projectRef: string;
  readonly schema: {
    readonly currentRevision: string;
    readonly minimumRuntimeRevision: string;
  };
  readonly storageBuckets: readonly BackupStorageBucket[];
}

export interface ProductionBackupObjectEvidence {
  readonly bytes: number;
  readonly key: string;
  readonly versionId: string;
}

export interface ProductionBackupCompletion {
  readonly appVersion: string;
  readonly backupId: string;
  readonly completedAt: string;
  readonly formatVersion: 1;
  readonly manifestKey: string;
  readonly manifestSha256: string;
  readonly objectCount: number;
  readonly objects: readonly ProductionBackupObjectEvidence[];
  readonly projectRef: string;
  readonly runPrefix: string;
  readonly schemaRevision: string;
  readonly status: "complete";
}

const backupIdPattern = /^\d{4}-\d{2}-\d{2}\/[1-9]\d*-[1-9]\d*$/u;
const sha256Pattern = /^[0-9a-f]{64}$/u;
const revisionPattern = /^\d{14}$/u;
const projectPattern = /^[a-z0-9]{20}$/u;
const appVersionPattern = /^[0-9a-f]{40}$/u;
const tablePattern = /^app[.][a-z][a-z0-9_]{0,62}$/u;
const bucketPattern = /^[a-z0-9][a-z0-9_-]{0,62}$/u;
const storageArchivePattern =
  /^storage\/[a-z0-9][a-z0-9_-]{0,62}\/[0-9]{8}[.]bin$/u;
const boundAuthUserIdsPath = "database/bound-auth-user-ids.json" as const;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const maximumBoundAuthUsers = 100_000;

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  return Object.keys(value).sort().join("\n") === [...keys].sort().join("\n");
}

function sortedUniqueStrings(
  value: unknown,
  pattern: RegExp,
): readonly string[] {
  if (!Array.isArray(value)) throw new Error("Invalid backup manifest.");
  const entries = value.map((entry) => {
    if (typeof entry !== "string" || !pattern.test(entry)) {
      throw new Error("Invalid backup manifest.");
    }
    return entry;
  });
  if (
    new Set(entries).size !== entries.length ||
    entries.join("\n") !== [...entries].sort().join("\n")
  ) {
    throw new Error("Invalid backup manifest.");
  }
  return entries;
}

function parseFile(value: unknown): BackupFileRecord {
  if (
    !object(value) ||
    !exactKeys(value, ["bytes", "path", "sha256"]) ||
    !Number.isSafeInteger(value.bytes) ||
    (value.bytes as number) < 0 ||
    typeof value.path !== "string" ||
    (value.path !== "database/app-data.dump" &&
      value.path !== boundAuthUserIdsPath &&
      !storageArchivePattern.test(value.path)) ||
    typeof value.sha256 !== "string" ||
    !sha256Pattern.test(value.sha256)
  ) {
    throw new Error("Invalid backup manifest.");
  }
  return {
    bytes: value.bytes as number,
    path: value.path,
    sha256: value.sha256,
  };
}

function parseStorageObject(value: unknown): BackupStorageObject {
  if (
    !object(value) ||
    !exactKeys(value, ["archivePath", "bytes", "etag", "key", "sha256"]) ||
    typeof value.archivePath !== "string" ||
    !storageArchivePattern.test(value.archivePath) ||
    !Number.isSafeInteger(value.bytes) ||
    (value.bytes as number) < 0 ||
    typeof value.etag !== "string" ||
    value.etag.length < 2 ||
    value.etag.length > 130 ||
    typeof value.key !== "string" ||
    value.key.length === 0 ||
    Buffer.byteLength(value.key, "utf8") > 1024 ||
    value.key.includes("\u0000") ||
    typeof value.sha256 !== "string" ||
    !sha256Pattern.test(value.sha256)
  ) {
    throw new Error("Invalid backup manifest.");
  }
  return {
    archivePath: value.archivePath,
    bytes: value.bytes as number,
    etag: value.etag,
    key: value.key,
    sha256: value.sha256,
  };
}

function parseStorageBucket(value: unknown): BackupStorageBucket {
  if (
    !object(value) ||
    !exactKeys(value, ["disposition", "name", "objects"]) ||
    (value.disposition !== "excluded" && value.disposition !== "exported") ||
    typeof value.name !== "string" ||
    !bucketPattern.test(value.name) ||
    !Array.isArray(value.objects)
  ) {
    throw new Error("Invalid backup manifest.");
  }
  const objects = value.objects.map(parseStorageObject);
  if (value.disposition === "excluded" && objects.length !== 0) {
    throw new Error("Invalid backup manifest.");
  }
  return {
    disposition: value.disposition,
    name: value.name,
    objects,
  };
}

export function parseProductionBackupManifest(
  value: unknown,
): ProductionBackupManifest {
  if (
    !object(value) ||
    !exactKeys(value, [
      "appVersion",
      "backupId",
      "createdAt",
      "database",
      "files",
      "formatVersion",
      "projectRef",
      "schema",
      "storageBuckets",
    ]) ||
    value.formatVersion !== 2 ||
    typeof value.appVersion !== "string" ||
    !appVersionPattern.test(value.appVersion) ||
    typeof value.backupId !== "string" ||
    !backupIdPattern.test(value.backupId) ||
    typeof value.createdAt !== "string" ||
    new Date(value.createdAt).toISOString() !== value.createdAt ||
    typeof value.projectRef !== "string" ||
    !projectPattern.test(value.projectRef) ||
    !object(value.database) ||
    !exactKeys(value.database, [
      "archivePath",
      "boundAuthUserIdsPath",
      "excludedTables",
      "exportedTables",
    ]) ||
    value.database.archivePath !== "database/app-data.dump" ||
    value.database.boundAuthUserIdsPath !== boundAuthUserIdsPath ||
    !object(value.schema) ||
    !exactKeys(value.schema, ["currentRevision", "minimumRuntimeRevision"]) ||
    typeof value.schema.currentRevision !== "string" ||
    !revisionPattern.test(value.schema.currentRevision) ||
    typeof value.schema.minimumRuntimeRevision !== "string" ||
    !revisionPattern.test(value.schema.minimumRuntimeRevision) ||
    value.schema.minimumRuntimeRevision > value.schema.currentRevision ||
    !Array.isArray(value.files) ||
    !Array.isArray(value.storageBuckets)
  ) {
    throw new Error("Invalid backup manifest.");
  }

  const excludedTables = sortedUniqueStrings(
    value.database.excludedTables,
    tablePattern,
  );
  const exportedTables = sortedUniqueStrings(
    value.database.exportedTables,
    tablePattern,
  );
  if (exportedTables.some((table) => new Set(excludedTables).has(table))) {
    throw new Error("Invalid backup manifest.");
  }
  const files = value.files.map(parseFile);
  const storageBuckets = value.storageBuckets.map(parseStorageBucket);
  const bucketNames = storageBuckets.map(({ name }) => name);
  if (
    new Set(bucketNames).size !== bucketNames.length ||
    bucketNames.join("\n") !== [...bucketNames].sort().join("\n")
  ) {
    throw new Error("Invalid backup manifest.");
  }

  const expectedFilePaths = [
    "database/app-data.dump",
    boundAuthUserIdsPath,
    ...storageBuckets.flatMap(({ objects }) =>
      objects.map(({ archivePath }) => archivePath),
    ),
  ].sort();
  const actualFilePaths = files.map(({ path: filePath }) => filePath);
  if (
    new Set(actualFilePaths).size !== actualFilePaths.length ||
    actualFilePaths.join("\n") !== expectedFilePaths.join("\n")
  ) {
    throw new Error("Invalid backup manifest.");
  }
  const filesByPath = new Map(files.map((file) => [file.path, file]));
  for (const bucket of storageBuckets) {
    for (const storedObject of bucket.objects) {
      const file = filesByPath.get(storedObject.archivePath);
      if (
        file?.bytes !== storedObject.bytes ||
        file.sha256 !== storedObject.sha256
      ) {
        throw new Error("Invalid backup manifest.");
      }
    }
  }

  return {
    appVersion: value.appVersion,
    backupId: value.backupId,
    createdAt: value.createdAt,
    database: {
      archivePath: "database/app-data.dump",
      boundAuthUserIdsPath,
      excludedTables,
      exportedTables,
    },
    files,
    formatVersion: 2,
    projectRef: value.projectRef,
    schema: {
      currentRevision: value.schema.currentRevision,
      minimumRuntimeRevision: value.schema.minimumRuntimeRevision,
    },
    storageBuckets,
  };
}

export function parseProductionBackupCompletion(
  value: unknown,
): ProductionBackupCompletion {
  if (
    !object(value) ||
    !exactKeys(value, [
      "appVersion",
      "backupId",
      "completedAt",
      "formatVersion",
      "manifestKey",
      "manifestSha256",
      "objectCount",
      "objects",
      "projectRef",
      "runPrefix",
      "schemaRevision",
      "status",
    ]) ||
    value.formatVersion !== 1 ||
    value.status !== "complete" ||
    typeof value.appVersion !== "string" ||
    !appVersionPattern.test(value.appVersion) ||
    typeof value.backupId !== "string" ||
    !backupIdPattern.test(value.backupId) ||
    typeof value.completedAt !== "string" ||
    new Date(value.completedAt).toISOString() !== value.completedAt ||
    typeof value.manifestSha256 !== "string" ||
    !sha256Pattern.test(value.manifestSha256) ||
    !Number.isSafeInteger(value.objectCount) ||
    !Array.isArray(value.objects) ||
    value.objectCount !== value.objects.length ||
    typeof value.projectRef !== "string" ||
    !projectPattern.test(value.projectRef) ||
    typeof value.schemaRevision !== "string" ||
    !revisionPattern.test(value.schemaRevision)
  ) {
    throw new Error("Invalid backup completion record.");
  }

  const runPrefix = `runs/${value.backupId}`;
  const manifestKey = `${runPrefix}/manifest.json`;
  if (value.runPrefix !== runPrefix || value.manifestKey !== manifestKey) {
    throw new Error("Invalid backup completion record.");
  }

  const objects = value.objects.map((entry) => {
    if (
      !object(entry) ||
      !exactKeys(entry, ["bytes", "key", "versionId"]) ||
      !Number.isSafeInteger(entry.bytes) ||
      (entry.bytes as number) < 0 ||
      typeof entry.key !== "string" ||
      typeof entry.versionId !== "string" ||
      entry.versionId.length === 0 ||
      entry.versionId === "null"
    ) {
      throw new Error("Invalid backup completion record.");
    }
    const relativeKey = entry.key.slice(runPrefix.length + 1);
    if (
      !entry.key.startsWith(`${runPrefix}/`) ||
      (relativeKey !== "database/app-data.dump" &&
        relativeKey !== boundAuthUserIdsPath &&
        relativeKey !== "manifest.json" &&
        !storageArchivePattern.test(relativeKey))
    ) {
      throw new Error("Invalid backup completion record.");
    }
    return {
      bytes: entry.bytes as number,
      key: entry.key,
      versionId: entry.versionId,
    };
  });
  const objectKeys = objects.map(({ key }) => key);
  if (
    new Set(objectKeys).size !== objectKeys.length ||
    objectKeys.join("\n") !== [...objectKeys].sort().join("\n") ||
    !objectKeys.includes(`${runPrefix}/database/app-data.dump`) ||
    !objectKeys.includes(`${runPrefix}/${boundAuthUserIdsPath}`) ||
    !objectKeys.includes(manifestKey)
  ) {
    throw new Error("Invalid backup completion record.");
  }

  return {
    appVersion: value.appVersion,
    backupId: value.backupId,
    completedAt: value.completedAt,
    formatVersion: 1,
    manifestKey,
    manifestSha256: value.manifestSha256,
    objectCount: value.objectCount as number,
    objects,
    projectRef: value.projectRef,
    runPrefix,
    schemaRevision: value.schemaRevision,
    status: "complete",
  };
}

export async function hashFile(
  filePath: string,
): Promise<{ readonly bytes: number; readonly sha256: string }> {
  const fileStat = await stat(filePath);
  if (!fileStat.isFile()) throw new Error("Backup file is unavailable.");
  const hash = createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    const input = createReadStream(filePath);
    input.on("data", (chunk) => hash.update(chunk));
    input.on("error", reject);
    input.on("end", resolve);
  });
  return { bytes: fileStat.size, sha256: hash.digest("hex") };
}

export async function createBackupFileRecord(
  root: string,
  relativePath: string,
): Promise<BackupFileRecord> {
  const digest = await hashFile(path.join(root, relativePath));
  return { ...digest, path: relativePath };
}

export function parseBoundAuthUserIds(value: unknown): readonly string[] {
  if (
    !object(value) ||
    !exactKeys(value, ["authUserIds", "schemaVersion"]) ||
    value.schemaVersion !== 1 ||
    !Array.isArray(value.authUserIds) ||
    value.authUserIds.length > maximumBoundAuthUsers
  ) {
    throw new Error("Invalid bound Auth user catalog.");
  }
  const ids = value.authUserIds.map((id) => {
    if (typeof id !== "string" || !uuidPattern.test(id)) {
      throw new Error("Invalid bound Auth user catalog.");
    }
    return id;
  });
  if (
    new Set(ids).size !== ids.length ||
    ids.join("\n") !== [...ids].sort().join("\n")
  ) {
    throw new Error("Invalid bound Auth user catalog.");
  }
  return Object.freeze(ids);
}

export async function writeBoundAuthUserIds(
  root: string,
  ids: readonly string[],
): Promise<void> {
  const authUserIds = parseBoundAuthUserIds({
    schemaVersion: 1,
    authUserIds: [...ids],
  });
  await writeFile(
    path.join(root, boundAuthUserIdsPath),
    `${JSON.stringify({ schemaVersion: 1, authUserIds }, null, 2)}\n`,
    { encoding: "utf8", flag: "wx", mode: 0o600 },
  );
}

export async function readBoundAuthUserIds(
  root: string,
  manifest: ProductionBackupManifest,
): Promise<readonly string[]> {
  try {
    return parseBoundAuthUserIds(
      JSON.parse(
        await readFile(
          path.join(root, manifest.database.boundAuthUserIdsPath),
          "utf8",
        ),
      ) as unknown,
    );
  } catch {
    throw new Error("Invalid bound Auth user catalog.");
  }
}

export async function writeProductionBackupManifest(
  root: string,
  manifest: ProductionBackupManifest,
): Promise<void> {
  const normalized = parseProductionBackupManifest(manifest);
  await writeFile(
    path.join(root, "manifest.json"),
    `${JSON.stringify(normalized, null, 2)}\n`,
    { encoding: "utf8", flag: "wx", mode: 0o600 },
  );
}

async function relativeFiles(root: string, directory = ""): Promise<string[]> {
  const entries = await readdir(path.join(root, directory), {
    withFileTypes: true,
  });
  const files: string[] = [];
  for (const entry of entries) {
    const relative = path.posix.join(directory, entry.name);
    if (entry.isDirectory())
      files.push(...(await relativeFiles(root, relative)));
    else if (entry.isFile()) files.push(relative);
    else throw new Error("Backup bundle contains an unsupported entry.");
  }
  return files.sort();
}

export async function verifyProductionBackupBundle(
  root: string,
): Promise<ProductionBackupManifest> {
  const manifest = parseProductionBackupManifest(
    JSON.parse(
      await readFile(path.join(root, "manifest.json"), "utf8"),
    ) as unknown,
  );
  const expectedPaths = [
    ...manifest.files.map(({ path: filePath }) => filePath),
    "manifest.json",
  ].sort();
  if ((await relativeFiles(root)).join("\n") !== expectedPaths.join("\n")) {
    throw new Error("Backup bundle inventory does not match its manifest.");
  }
  for (const file of manifest.files) {
    const digest = await hashFile(path.join(root, file.path));
    if (digest.bytes !== file.bytes || digest.sha256 !== file.sha256) {
      throw new Error("Backup bundle checksum verification failed.");
    }
  }
  await readBoundAuthUserIds(root, manifest);
  return manifest;
}

export function isBackupId(value: string): boolean {
  return backupIdPattern.test(value);
}
