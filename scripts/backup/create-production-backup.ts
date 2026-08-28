import { spawnSync } from "node:child_process";
import { mkdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  loadProductionBackupSourceConfig,
  type ProductionBackupSourceConfig,
} from "../../packages/config/src/backup.js";
import { Client } from "pg";

import {
  MAX_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
} from "../../packages/database/src/schema-compatibility.js";
import {
  readDatabaseTableInventory,
  readProductionBackupClassification,
  verifyDatabaseBackupClassification,
  type ProductionBackupClassification,
  type VerifiedDatabaseClassification,
} from "./classification.js";
import {
  createBackupFileRecord,
  hashFile,
  isBackupId,
  verifyProductionBackupBundle,
  writeProductionBackupManifest,
  type BackupStorageBucket,
  type BackupStorageObject,
  type ProductionBackupManifest,
} from "./manifest.js";

const failureMessage = "Production backup capture failed.";
export const postgresDumpImage =
  "docker.io/library/postgres:17.6-bookworm@sha256:f3bd19c606e442c3d7bdfa8002e03fe260a1023351e0ea4598032022b68dd6e3";

export interface CommandResult {
  readonly status: number | null;
  readonly stdout: string;
}

export interface CommandRunner {
  readonly run: (
    command: string,
    arguments_: readonly string[],
  ) => CommandResult;
}

interface DatabaseSnapshot {
  readonly classification: VerifiedDatabaseClassification;
  readonly currentRevision: string;
  readonly minimumRuntimeRevision: string;
}

interface ListedStorageObject {
  readonly ETag: string;
  readonly Key: string;
  readonly Size: number;
}

export function systemCommandRunner(): CommandRunner {
  return {
    run: (command, arguments_) => {
      const result = spawnSync(command, arguments_, {
        encoding: "utf8",
        maxBuffer: 100 * 1024 * 1024,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
      return {
        status:
          result.error === undefined && result.signal === null
            ? result.status
            : null,
        stdout: typeof result.stdout === "string" ? result.stdout : "",
      };
    },
  };
}

function checked(
  runner: CommandRunner,
  command: string,
  arguments_: readonly string[],
): string {
  const result = runner.run(command, arguments_);
  if (result.status !== 0) throw new Error(failureMessage);
  return result.stdout;
}

function parsedJson(output: string): unknown {
  try {
    return JSON.parse(output) as unknown;
  } catch {
    throw new Error(failureMessage);
  }
}

async function inspectDatabase(
  config: ProductionBackupSourceConfig,
  classification: ProductionBackupClassification,
): Promise<DatabaseSnapshot> {
  const client = new Client({
    application_name: "provena_production_backup_capture",
    connectionString: config.databaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  try {
    await client.connect();
    const state = await client.query<{
      current_revision: string | null;
      minimum_runtime_revision: string | null;
    }>(
      `select state.current_revision, state.minimum_runtime_revision
       from app.current_backup_schema_state() as state`,
    );
    const row = state.rows[0];
    if (
      state.rows.length !== 1 ||
      row?.current_revision !== MAX_SCHEMA_REVISION ||
      row.minimum_runtime_revision !== MINIMUM_RUNTIME_SCHEMA_REVISION
    ) {
      throw new Error(failureMessage);
    }
    return {
      classification: verifyDatabaseBackupClassification(
        classification,
        await readDatabaseTableInventory(client),
      ),
      currentRevision: row.current_revision,
      minimumRuntimeRevision: row.minimum_runtime_revision,
    };
  } finally {
    await client.end();
  }
}

function sameDatabaseSnapshot(
  before: DatabaseSnapshot,
  after: DatabaseSnapshot,
): boolean {
  return JSON.stringify(before) === JSON.stringify(after);
}

export function postgresDumpArguments(
  outputRoot: string,
  excludedTables: readonly string[],
): readonly string[] {
  const owner = statSync(outputRoot);
  return [
    "run",
    "--rm",
    "--user",
    `${owner.uid}:${owner.gid}`,
    "--env-file",
    path.join(outputRoot, "pg.env"),
    "--volume",
    `${outputRoot}:/backup`,
    postgresDumpImage,
    "pg_dump",
    "--format=custom",
    "--compress=gzip:9",
    "--data-only",
    "--no-owner",
    "--no-privileges",
    "--no-large-objects",
    "--enable-row-security",
    "--schema=app",
    ...excludedTables.flatMap((table) => ["--exclude-table", table]),
    "--file=/backup/database/app-data.dump",
  ];
}

function writePostgresEnvironment(
  outputRoot: string,
  databaseUrl: string,
): string {
  const parsed = new URL(databaseUrl);
  const values = {
    PGAPPNAME: "provena_production_backup_dump",
    PGCONNECT_TIMEOUT: "10",
    PGDATABASE: decodeURIComponent(parsed.pathname.slice(1)),
    PGHOST: parsed.hostname,
    PGPASSWORD: decodeURIComponent(parsed.password),
    PGPORT: parsed.port,
    PGSSLMODE: parsed.searchParams.get("sslmode") ?? "",
    PGUSER: decodeURIComponent(parsed.username),
  };
  if (Object.values(values).some((value) => /[\r\n]/u.test(value))) {
    throw new Error(failureMessage);
  }
  const filePath = path.join(outputRoot, "pg.env");
  writeFileSync(
    filePath,
    `${Object.entries(values)
      .map(([name, value]) => `${name}=${value}`)
      .join("\n")}\n`,
    { encoding: "utf8", flag: "wx", mode: 0o600 },
  );
  return filePath;
}

async function captureDatabase(
  runner: CommandRunner,
  config: ProductionBackupSourceConfig,
  outputRoot: string,
  excludedTables: readonly string[],
): Promise<void> {
  checked(runner, "docker", ["pull", postgresDumpImage]);
  const environmentFile = writePostgresEnvironment(
    outputRoot,
    config.databaseUrl,
  );
  try {
    checked(
      runner,
      "docker",
      postgresDumpArguments(outputRoot, excludedTables),
    );
  } finally {
    unlinkSync(environmentFile);
  }
}

function awsJson(
  runner: CommandRunner,
  arguments_: readonly string[],
): unknown {
  return parsedJson(
    checked(runner, "aws", [
      "--no-cli-pager",
      ...arguments_,
      "--output",
      "json",
    ]),
  );
}

function storageArguments(
  config: ProductionBackupSourceConfig,
  arguments_: readonly string[],
): readonly string[] {
  return [
    ...arguments_,
    "--endpoint-url",
    config.storage.endpoint,
    "--region",
    config.storage.region,
  ];
}

function storageBucketNames(
  runner: CommandRunner,
  config: ProductionBackupSourceConfig,
): readonly string[] {
  const value = awsJson(
    runner,
    storageArguments(config, ["s3api", "list-buckets"]),
  );
  if (
    typeof value !== "object" ||
    value === null ||
    !("Buckets" in value) ||
    !Array.isArray(value.Buckets)
  ) {
    throw new Error(failureMessage);
  }
  const names = value.Buckets.map((bucket) => {
    if (
      typeof bucket !== "object" ||
      bucket === null ||
      !("Name" in bucket) ||
      typeof bucket.Name !== "string"
    ) {
      throw new Error(failureMessage);
    }
    return bucket.Name;
  }).sort();
  if (new Set(names).size !== names.length) throw new Error(failureMessage);
  return names;
}

function listedStorageObjects(
  runner: CommandRunner,
  config: ProductionBackupSourceConfig,
  bucket: string,
): readonly ListedStorageObject[] {
  const value = awsJson(
    runner,
    storageArguments(config, ["s3api", "list-objects-v2", "--bucket", bucket]),
  );
  if (typeof value !== "object" || value === null) {
    throw new Error(failureMessage);
  }
  const contents =
    "Contents" in value && value.Contents !== undefined ? value.Contents : [];
  if (!Array.isArray(contents)) throw new Error(failureMessage);
  const objects = contents.map((entry) => {
    if (
      typeof entry !== "object" ||
      entry === null ||
      !("Key" in entry) ||
      typeof entry.Key !== "string" ||
      entry.Key.length === 0 ||
      Buffer.byteLength(entry.Key, "utf8") > 1024 ||
      entry.Key.includes("\u0000") ||
      !("ETag" in entry) ||
      typeof entry.ETag !== "string" ||
      !("Size" in entry) ||
      !Number.isSafeInteger(entry.Size) ||
      (entry.Size as number) < 0
    ) {
      throw new Error(failureMessage);
    }
    return { ETag: entry.ETag, Key: entry.Key, Size: entry.Size as number };
  });
  objects.sort((left, right) => left.Key.localeCompare(right.Key, "en"));
  if (new Set(objects.map(({ Key }) => Key)).size !== objects.length) {
    throw new Error(failureMessage);
  }
  return objects;
}

async function captureStorageBucket(
  runner: CommandRunner,
  config: ProductionBackupSourceConfig,
  outputRoot: string,
  bucket: string,
): Promise<readonly BackupStorageObject[]> {
  const before = listedStorageObjects(runner, config, bucket);
  const bucketDirectory = path.join(outputRoot, "storage", bucket);
  mkdirSync(bucketDirectory, { mode: 0o700 });
  const captured: BackupStorageObject[] = [];
  for (const [index, object] of before.entries()) {
    const archivePath = `storage/${bucket}/${String(index).padStart(8, "0")}.bin`;
    const destination = path.join(outputRoot, archivePath);
    const response = parsedJson(
      checked(runner, "aws", [
        "--no-cli-pager",
        "--output",
        "json",
        "--endpoint-url",
        config.storage.endpoint,
        "--region",
        config.storage.region,
        "s3api",
        "get-object",
        "--bucket",
        bucket,
        "--key",
        object.Key,
        destination,
      ]),
    );
    if (
      typeof response !== "object" ||
      response === null ||
      !("ETag" in response) ||
      response.ETag !== object.ETag ||
      !("ContentLength" in response) ||
      response.ContentLength !== object.Size
    ) {
      throw new Error(failureMessage);
    }
    const digest = await hashFile(destination);
    if (digest.bytes !== object.Size) throw new Error(failureMessage);
    captured.push({
      archivePath,
      bytes: digest.bytes,
      etag: object.ETag,
      key: object.Key,
      sha256: digest.sha256,
    });
  }
  const after = listedStorageObjects(runner, config, bucket);
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    throw new Error(failureMessage);
  }
  return captured;
}

async function captureStorage(
  runner: CommandRunner,
  config: ProductionBackupSourceConfig,
  classification: ProductionBackupClassification,
  outputRoot: string,
): Promise<readonly BackupStorageBucket[]> {
  const classifiedNames = classification.storageBuckets.map(({ name }) => name);
  if (
    storageBucketNames(runner, config).join("\n") !== classifiedNames.join("\n")
  ) {
    throw new Error(failureMessage);
  }
  const buckets: BackupStorageBucket[] = [];
  mkdirSync(path.join(outputRoot, "storage"), { mode: 0o700 });
  for (const bucket of classification.storageBuckets) {
    buckets.push({
      disposition: bucket.disposition,
      name: bucket.name,
      objects:
        bucket.disposition === "exported"
          ? await captureStorageBucket(runner, config, outputRoot, bucket.name)
          : [],
    });
  }
  return buckets;
}

export async function createProductionBackup(
  backupId: string,
  outputRoot: string,
  config: ProductionBackupSourceConfig,
  classification: ProductionBackupClassification,
  runner: CommandRunner,
  createdAt = new Date(),
): Promise<ProductionBackupManifest> {
  if (!isBackupId(backupId) || !path.isAbsolute(outputRoot)) {
    throw new Error(failureMessage);
  }
  mkdirSync(outputRoot, { mode: 0o700 });
  mkdirSync(path.join(outputRoot, "database"), { mode: 0o700 });

  const before = await inspectDatabase(config, classification);
  await captureDatabase(
    runner,
    config,
    outputRoot,
    before.classification.excludedTables,
  );
  const storageBuckets = await captureStorage(
    runner,
    config,
    classification,
    outputRoot,
  );
  const after = await inspectDatabase(config, classification);
  if (!sameDatabaseSnapshot(before, after)) throw new Error(failureMessage);

  const files = [
    await createBackupFileRecord(outputRoot, "database/app-data.dump"),
    ...storageBuckets.flatMap(({ objects }) =>
      objects.map(({ archivePath, bytes, sha256 }) => ({
        bytes,
        path: archivePath,
        sha256,
      })),
    ),
  ].sort((left, right) => left.path.localeCompare(right.path, "en"));
  const manifest: ProductionBackupManifest = {
    appVersion: config.appVersion,
    backupId,
    createdAt: createdAt.toISOString(),
    database: {
      archivePath: "database/app-data.dump",
      excludedTables: before.classification.excludedTables,
      exportedTables: before.classification.exportedTables,
    },
    files,
    formatVersion: 1,
    projectRef: config.projectRef,
    schema: {
      currentRevision: before.currentRevision,
      minimumRuntimeRevision: before.minimumRuntimeRevision,
    },
    storageBuckets,
  };
  await writeProductionBackupManifest(outputRoot, manifest);
  return verifyProductionBackupBundle(outputRoot);
}

interface CreateDependencies {
  readonly loadConfig: () => ProductionBackupSourceConfig;
  readonly readClassification: () => ProductionBackupClassification;
  readonly runner: CommandRunner;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
}

export async function runProductionBackupCreateCli(
  arguments_: readonly string[],
  dependencies: CreateDependencies,
): Promise<number> {
  const normalized =
    arguments_[0] === "--" ? arguments_.slice(1) : [...arguments_];
  if (
    normalized.length !== 2 ||
    normalized[0] === undefined ||
    normalized[1] === undefined
  ) {
    dependencies.stderr(
      "Usage: pnpm backup:production:create -- <backup-id> <absolute-output-directory>",
    );
    return 2;
  }
  try {
    const classification = dependencies.readClassification();
    const config = dependencies.loadConfig();
    await createProductionBackup(
      normalized[0],
      normalized[1],
      config,
      classification,
      dependencies.runner,
    );
    dependencies.stdout("Production backup capture passed.");
    return 0;
  } catch {
    dependencies.stderr(failureMessage);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runProductionBackupCreateCli(process.argv.slice(2), {
    loadConfig: loadProductionBackupSourceConfig,
    readClassification: readProductionBackupClassification,
    runner: systemCommandRunner(),
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
