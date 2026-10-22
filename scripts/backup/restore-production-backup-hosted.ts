import { statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { Client, type ClientConfig } from "pg";
import { withDeferredRecoveryForeignKeys } from "./recovery-foreign-keys.js";

import {
  loadHostedProductionRecoveryConfig,
  type HostedProductionRecoveryConfig,
} from "../../packages/config/src/backup.js";
import {
  MAX_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
} from "../../packages/database/src/schema-compatibility.js";
import {
  verifiedPostgresConnection,
  verifiedSupabaseCliDatabaseUrl,
  withSupabaseRootCertificateFile,
} from "@provena/database/transport-security";
import { readCheckedMigrationInventory } from "../database/checked-migration-inventory.js";
import type { MigrationFile } from "../database/migration-contract.js";
import { verifyHostedMigrationState } from "../database/provision-hosted-database.js";
import {
  repositoryRoot,
  supabaseCliEntrypoint,
} from "../database/supabase-cli.js";
import {
  readDatabaseTableInventory,
  readProductionBackupClassification,
  verifyDatabaseBackupClassification,
  type VerifiedDatabaseClassification,
} from "./classification.js";
import {
  postgresDumpImage,
  systemCommandRunner,
  type CommandEnvironment,
  type CommandResult,
  type CommandRunner,
} from "./create-production-backup.js";
import {
  isBackupId,
  readBoundAuthUserIds,
  verifyProductionBackupBundle,
  type ProductionBackupManifest,
} from "./manifest.js";
import {
  clearRecoveryAuthUserPlaceholders,
  createRecoveryAuthUserPlaceholders,
  readProductionBackupRowCounts,
  verifyProductionBackupSchema,
} from "./verify-production-backup-recovery.js";

const failureMessage = "Hosted production backup recovery drill failed.";
const projectRefPattern = /^[a-z0-9]{20}$/u;
const postgresRootCertificateContainerPath =
  "/tmp/provena-supabase-root-2021.crt";

export interface HostedProductionRecoverySummary {
  readonly backupId: string;
  readonly exportedTables: number;
  readonly recoveryProjectRef: string;
}

interface HostedRecoveryPreflight {
  readonly inventory: readonly MigrationFile[];
  readonly manifest: ProductionBackupManifest;
}

export interface HostedRecoveryDependencies {
  readonly readInventory: () => Promise<readonly MigrationFile[]>;
  readonly resetTarget: (
    config: HostedProductionRecoveryConfig,
    runner: CommandRunner,
  ) => Promise<void>;
  readonly restoreData: (
    config: HostedProductionRecoveryConfig,
    bundleRoot: string,
    manifest: ProductionBackupManifest,
    runner: CommandRunner,
  ) => Promise<void>;
  readonly verifyBundle: (
    bundleRoot: string,
  ) => Promise<ProductionBackupManifest>;
  readonly verifyCleanTarget: (
    config: HostedProductionRecoveryConfig,
    inventory: readonly MigrationFile[],
  ) => Promise<void>;
  readonly verifyRestoredTarget: (
    config: HostedProductionRecoveryConfig,
    inventory: readonly MigrationFile[],
    manifest: ProductionBackupManifest,
  ) => Promise<number>;
}

interface HostedRecoveryCliDependencies {
  readonly cleanup: (
    confirmation: string,
    config: HostedProductionRecoveryConfig,
    runner: CommandRunner,
  ) => Promise<void>;
  readonly loadConfig: () => HostedProductionRecoveryConfig;
  readonly preflight: (
    backupId: string,
    bundleRoot: string,
    confirmation: string,
    config: HostedProductionRecoveryConfig,
  ) => Promise<HostedRecoveryPreflight>;
  readonly restore: (
    backupId: string,
    bundleRoot: string,
    confirmation: string,
    config: HostedProductionRecoveryConfig,
    runner: CommandRunner,
  ) => Promise<HostedProductionRecoverySummary>;
  readonly runner: CommandRunner;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
}

function fail(): never {
  throw new Error(failureMessage);
}

function reportStage(stage: string, state: "started" | "passed"): void {
  console.log(`Hosted recovery stage ${stage}: ${state}.`);
}

/** Never include the CLI's raw stderr: it can contain the database URL. */
export function classifyRecoveryDatabaseFailure(detail: unknown): string {
  const code =
    typeof detail === "object" && detail !== null && "code" in detail
      ? detail.code
      : undefined;
  if (code === "28P01" || code === "28000") return "authentication_rejected";
  if (code === "ENOTFOUND") return "dns_not_found";
  if (code === "EAI_AGAIN") return "dns_temporary_failure";
  if (code === "ETIMEDOUT") return "connection_timeout";
  if (code === "ECONNREFUSED") return "connection_refused";
  if (code === "ENETUNREACH") return "network_unreachable";

  const message =
    typeof detail === "string"
      ? detail
      : detail instanceof Error
        ? detail.message
        : "";
  if (
    /password authentication failed|invalid password|SASL.*authentication failed/iu.test(
      message,
    )
  ) {
    return "authentication_rejected";
  }
  if (/no such host|ENOTFOUND/iu.test(message)) return "dns_not_found";
  if (/EAI_AGAIN/iu.test(message)) return "dns_temporary_failure";
  if (/timeout|timed out/iu.test(message)) return "connection_timeout";
  if (/connection refused|ECONNREFUSED/iu.test(message))
    return "connection_refused";
  if (/network is unreachable|ENETUNREACH/iu.test(message))
    return "network_unreachable";
  if (/certificate|tls|x509/iu.test(message)) return "tls_validation_failed";
  if (
    /permission denied|insufficient privilege|must be owner of/iu.test(message)
  ) {
    return "insufficient_privilege";
  }
  return "unclassified";
}

/** The pinned Supabase CLI writes structured errors to stdout. Never log its raw output. */
export function classifySupabaseCliResetFailure(result: CommandResult): string {
  const output = `${result.stderr ?? ""}\n${result.stdout}`;
  const category = classifyRecoveryDatabaseFailure(output);
  if (category !== "unclassified") return category;

  let errorCode = "none";
  for (const line of output.split("\n")) {
    const candidate = line.trim();
    if (!candidate.startsWith("{")) continue;
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        "error" in parsed &&
        typeof parsed.error === "object" &&
        parsed.error !== null &&
        "code" in parsed.error &&
        typeof parsed.error.code === "string" &&
        /^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(parsed.error.code)
      ) {
        errorCode = parsed.error.code;
        break;
      }
    } catch {
      // Ignore non-JSON output without reflecting any part of it into logs.
    }
  }

  // These markers are fixed literals, never fragments copied from CLI output.
  const withoutUrls = output.replace(
    /postgres(?:ql)?:\/\/\S+/giu,
    "[DATABASE_URL]",
  );
  const markers = [
    ["auth", /\bauth(?:entication)?\b/iu],
    ["config", /\bconfig(?:uration)?\b/iu],
    ["docker", /\bdocker\b/iu],
    ["extension", /\bextension\b/iu],
    ["filesystem", /\bfile\s*system\b|\bfilesystem\b/iu],
    ["flag", /\bflag\b/iu],
    ["function", /\bfunction\b/iu],
    ["invalid", /\binvalid\b/iu],
    ["migration", /\bmigration\b/iu],
    ["parse", /\bpars(?:e|ing)\b/iu],
    ["permission", /\bpermission\b|\bprivilege\b/iu],
    ["project", /\bproject\b/iu],
    ["role", /\brole\b/iu],
    ["schema", /\bschema\b/iu],
    ["storage", /\bstorage\b/iu],
    ["transaction", /\btransaction\b/iu],
    ["unsupported", /\bunsupported\b/iu],
  ] as const;
  const matched = markers
    .filter(([, pattern]) => pattern.test(withoutUrls))
    .map(([name]) => name);
  return [
    `cli_status_${result.status === null ? "null" : result.status}`,
    `code_${errorCode}`,
    `stdout_${result.stdout.length > 0 ? "yes" : "no"}`,
    `stderr_${(result.stderr?.length ?? 0) > 0 ? "yes" : "no"}`,
    `markers_${matched.join("_") || "none"}`,
  ].join("__");
}

function checked(
  runner: CommandRunner,
  command: string,
  arguments_: readonly string[],
  environment?: CommandEnvironment,
): void {
  if (runner.run(command, arguments_, environment).status !== 0) fail();
}

function storageEnvironment(
  config: HostedProductionRecoveryConfig,
): CommandEnvironment {
  return {
    AWS_ACCESS_KEY_ID: config.storage.accessKeyId,
    AWS_SECRET_ACCESS_KEY: config.storage.secretAccessKey,
  };
}

function storageArguments(
  config: HostedProductionRecoveryConfig,
  arguments_: readonly string[],
): readonly string[] {
  return [
    "--no-cli-pager",
    "--output",
    "json",
    "--endpoint-url",
    config.storage.endpoint,
    "--region",
    config.storage.region,
    ...arguments_,
  ];
}

function storageJson(
  runner: CommandRunner,
  config: HostedProductionRecoveryConfig,
  arguments_: readonly string[],
): unknown {
  const result = runner.run(
    "aws",
    storageArguments(config, arguments_),
    storageEnvironment(config),
  );
  if (result.status !== 0) fail();
  try {
    return JSON.parse(result.stdout) as unknown;
  } catch {
    fail();
  }
}

function exactStorageBuckets(manifest: ProductionBackupManifest): boolean {
  const classification = readProductionBackupClassification();
  return (
    manifest.storageBuckets.length === classification.storageBuckets.length &&
    manifest.storageBuckets.every(
      (bucket, index) =>
        bucket.name === classification.storageBuckets[index]?.name &&
        bucket.disposition ===
          classification.storageBuckets[index]?.disposition,
    )
  );
}

function sameStrings(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

export function verifyHostedRecoveryPreflight(
  backupId: string,
  confirmation: string,
  config: HostedProductionRecoveryConfig,
  inventory: readonly Pick<MigrationFile, "version">[],
  manifest: ProductionBackupManifest,
): void {
  const classification = readProductionBackupClassification();
  const expectedExportedTables = classification.databaseTables
    .filter(({ disposition }) => disposition === "exported")
    .map(({ name }) => name);
  const expectedExcludedTables = classification.databaseTables
    .filter(({ disposition }) => disposition !== "exported")
    .map(({ name }) => name);

  if (
    confirmation !== config.projectRef ||
    manifest.formatVersion !== 2 ||
    manifest.backupId !== backupId ||
    manifest.projectRef !== config.productionProjectRef ||
    manifest.schema.currentRevision !== MAX_SCHEMA_REVISION ||
    manifest.schema.minimumRuntimeRevision !==
      MINIMUM_RUNTIME_SCHEMA_REVISION ||
    inventory.at(-1)?.version !== MAX_SCHEMA_REVISION ||
    !exactStorageBuckets(manifest) ||
    !sameStrings(manifest.database.exportedTables, expectedExportedTables) ||
    !sameStrings(manifest.database.excludedTables, expectedExcludedTables)
  ) {
    fail();
  }
}

export async function preflightHostedProductionBackupRecovery(
  backupId: string,
  bundleRoot: string,
  confirmation: string,
  config: HostedProductionRecoveryConfig,
  dependencies: Pick<
    HostedRecoveryDependencies,
    "readInventory" | "verifyBundle"
  > = hostedRecoveryDependencies,
): Promise<HostedRecoveryPreflight> {
  if (
    !isBackupId(backupId) ||
    !path.isAbsolute(bundleRoot) ||
    !projectRefPattern.test(confirmation)
  ) {
    fail();
  }
  const manifest = await dependencies.verifyBundle(bundleRoot);
  const inventory = await dependencies.readInventory();
  verifyHostedRecoveryPreflight(
    backupId,
    confirmation,
    config,
    inventory,
    manifest,
  );
  return { inventory, manifest };
}

export function hostedPostgresRestoreArguments(
  bundleRoot: string,
  rootCertificatePath: string,
): readonly string[] {
  if (
    !path.isAbsolute(bundleRoot) ||
    !path.isAbsolute(rootCertificatePath) ||
    rootCertificatePath.includes("\0")
  ) {
    fail();
  }
  const owner = statSync(bundleRoot);
  return [
    "run",
    "--rm",
    "--user",
    `${owner.uid}:${owner.gid}`,
    "--env-file",
    path.join(bundleRoot, "pg-restore-hosted.env"),
    "--env",
    "PGSSLMODE=verify-full",
    "--env",
    `PGSSLROOTCERT=${postgresRootCertificateContainerPath}`,
    "--volume",
    `${bundleRoot}:/backup:ro`,
    "--volume",
    `${rootCertificatePath}:${postgresRootCertificateContainerPath}:ro`,
    postgresDumpImage,
    "pg_restore",
    "--dbname",
    "postgres",
    "--exit-on-error",
    "--single-transaction",
    "--data-only",
    "--schema",
    "app",
    "--role",
    "provena_migrator",
    "--no-owner",
    "--no-privileges",
    "/backup/database/app-data.dump",
  ];
}

function writeHostedRestoreEnvironment(
  bundleRoot: string,
  databaseUrl: string,
): string {
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    fail();
  }
  const values = {
    PGAPPNAME: "provena_hosted_backup_recovery",
    PGCONNECT_TIMEOUT: "10",
    PGDATABASE: decodeURIComponent(parsed.pathname.slice(1)),
    PGHOST: parsed.hostname,
    PGPASSWORD: decodeURIComponent(parsed.password),
    PGPORT: parsed.port,
    PGUSER: decodeURIComponent(parsed.username),
  };
  if (Object.values(values).some((value) => /[\r\n]/u.test(value))) fail();

  const environmentPath = path.join(bundleRoot, "pg-restore-hosted.env");
  writeFileSync(
    environmentPath,
    `${Object.entries(values)
      .map(([name, value]) => `${name}=${value}`)
      .join("\n")}\n`,
    { encoding: "utf8", flag: "wx", mode: 0o600 },
  );
  return environmentPath;
}

type ListedRecoveryStorageObject = Readonly<{
  etag: string;
  key: string;
  size: number;
}>;

function storageBucketNames(
  runner: CommandRunner,
  config: HostedProductionRecoveryConfig,
): readonly string[] {
  const value = storageJson(runner, config, ["s3api", "list-buckets"]);
  if (
    typeof value !== "object" ||
    value === null ||
    !("Buckets" in value) ||
    !Array.isArray(value.Buckets)
  ) {
    fail();
  }
  const names = value.Buckets.map((bucket) => {
    if (
      typeof bucket !== "object" ||
      bucket === null ||
      !("Name" in bucket) ||
      typeof bucket.Name !== "string"
    ) {
      fail();
    }
    return bucket.Name;
  }).sort();
  if (new Set(names).size !== names.length) fail();
  return names;
}

function storageObjects(
  runner: CommandRunner,
  config: HostedProductionRecoveryConfig,
  bucket: string,
): readonly ListedRecoveryStorageObject[] {
  const value = storageJson(runner, config, [
    "s3api",
    "list-objects-v2",
    "--bucket",
    bucket,
  ]);
  if (typeof value !== "object" || value === null) fail();
  const contents =
    "Contents" in value && value.Contents !== undefined ? value.Contents : [];
  if (!Array.isArray(contents)) fail();
  const objects = contents.map((entry) => {
    if (
      typeof entry !== "object" ||
      entry === null ||
      !("Key" in entry) ||
      typeof entry.Key !== "string" ||
      !("ETag" in entry) ||
      typeof entry.ETag !== "string" ||
      !("Size" in entry) ||
      !Number.isSafeInteger(entry.Size) ||
      (entry.Size as number) < 0
    ) {
      fail();
    }
    return {
      etag: entry.ETag,
      key: entry.Key,
      size: entry.Size as number,
    };
  });
  objects.sort((left, right) => left.key.localeCompare(right.key, "en"));
  if (new Set(objects.map(({ key }) => key)).size !== objects.length) fail();
  return objects;
}

function expectedStorageBucketNames(): readonly string[] {
  return readProductionBackupClassification().storageBuckets.map(
    ({ name }) => name,
  );
}

function sameStorageObjects(
  actual: readonly ListedRecoveryStorageObject[],
  expected: ProductionBackupManifest["storageBuckets"][number]["objects"],
): boolean {
  const sortedExpected = [...expected]
    .map((object) => ({
      etag: object.etag,
      key: object.key,
      size: object.bytes,
    }))
    .sort((left, right) => left.key.localeCompare(right.key, "en"));
  return JSON.stringify(actual) === JSON.stringify(sortedExpected);
}

export function clearHostedRecoveryStorage(
  config: HostedProductionRecoveryConfig,
  runner: CommandRunner,
): void {
  const expectedBuckets = expectedStorageBucketNames();
  const actualBuckets = storageBucketNames(runner, config);
  if (actualBuckets.some((bucket) => !expectedBuckets.includes(bucket))) {
    fail();
  }
  for (const bucket of actualBuckets) {
    for (const object of storageObjects(runner, config, bucket)) {
      checked(
        runner,
        "aws",
        storageArguments(config, [
          "s3api",
          "delete-object",
          "--bucket",
          bucket,
          "--key",
          object.key,
        ]),
        storageEnvironment(config),
      );
    }
    if (storageObjects(runner, config, bucket).length !== 0) fail();
    // Hosted reset preserves Storage; migrations recreate these classified buckets.
    checked(
      runner,
      "aws",
      storageArguments(config, ["s3api", "delete-bucket", "--bucket", bucket]),
      storageEnvironment(config),
    );
  }
  if (storageBucketNames(runner, config).length !== 0) fail();
}

export function restoreHostedRecoveryStorage(
  config: HostedProductionRecoveryConfig,
  bundleRoot: string,
  manifest: ProductionBackupManifest,
  runner: CommandRunner,
): void {
  if (
    !path.isAbsolute(bundleRoot) ||
    JSON.stringify(storageBucketNames(runner, config)) !==
      JSON.stringify(expectedStorageBucketNames()) ||
    !exactStorageBuckets(manifest)
  ) {
    fail();
  }
  for (const bucket of manifest.storageBuckets) {
    if (storageObjects(runner, config, bucket.name).length !== 0) fail();
    for (const object of bucket.objects) {
      const body = path.join(bundleRoot, object.archivePath);
      const file = statSync(body);
      if (!file.isFile() || file.size !== object.bytes) fail();
      checked(
        runner,
        "aws",
        storageArguments(config, [
          "s3api",
          "put-object",
          "--bucket",
          bucket.name,
          "--key",
          object.key,
          "--body",
          body,
        ]),
        storageEnvironment(config),
      );
    }
    if (
      !sameStorageObjects(
        storageObjects(runner, config, bucket.name),
        bucket.objects,
      )
    ) {
      fail();
    }
  }
}

export async function resetHostedRecoveryOwnedSchemas(client: {
  readonly query: (sql: string) => Promise<unknown>;
}): Promise<void> {
  await client.query("begin");
  try {
    await client.query(`do $recovery$
      begin
        if current_user <> 'postgres'
          or pg_catalog.current_database() <> 'postgres'
          or exists (select 1 from auth.users)
          or exists (select 1 from auth.identities)
          or exists (
            select 1 from pg_catalog.pg_roles
            where rolcanlogin and rolname ~ '^provena_'
          )
          or exists (
            select 1 from pg_catalog.pg_namespace as namespace
            join pg_catalog.pg_roles as owner on owner.oid = namespace.nspowner
            where namespace.nspname in ('app', 'private')
              and owner.rolname <> 'provena_migrator'
          ) then
          raise exception 'Hosted recovery schema reset boundary failed';
        end if;
        if exists (
          select 1 from pg_catalog.pg_namespace
          where nspname in ('app', 'private')
        ) then
          -- The owner grant permits SET ROLE but deliberately disables inheritance.
          execute 'set local role provena_migrator';
          execute 'drop schema if exists app, private cascade';
        end if;
      end
    $recovery$`);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

async function resetHostedRecoveryTarget(
  config: HostedProductionRecoveryConfig,
  runner: CommandRunner,
): Promise<void> {
  reportStage("clear_storage", "started");
  clearHostedRecoveryStorage(config, runner);
  reportStage("clear_storage", "passed");
  reportStage("connect_database", "started");
  try {
    await withRecoveryDatabase(
      config,
      "provena_hosted_recovery_pre_reset",
      async (client) => {
        const result = await client.query<{ readonly database_name: string }>(
          "select pg_catalog.current_database() as database_name",
        );
        if (
          result.rows.length !== 1 ||
          result.rows[0]?.database_name !== "postgres"
        ) {
          fail();
        }
      },
    );
  } catch (error) {
    console.log(
      `Hosted recovery database connection failure: ${classifyRecoveryDatabaseFailure(error)}.`,
    );
    fail();
  }
  reportStage("connect_database", "passed");
  reportStage("reset_database", "started");
  try {
    await withRecoveryDatabase(
      config,
      "provena_hosted_recovery_schema_reset",
      resetHostedRecoveryOwnedSchemas,
    );
  } catch (error) {
    console.log(
      `Hosted recovery schema reset failure: ${classifyRecoveryDatabaseFailure(error)}.`,
    );
    fail();
  }
  withSupabaseRootCertificateFile((rootCertificatePath) => {
    const result = runner.run(
      process.execPath,
      hostedSupabaseResetArguments(config, rootCertificatePath),
    );
    if (result.status !== 0) {
      console.log(
        `Hosted recovery database reset failure: ${classifySupabaseCliResetFailure(result)}.`,
      );
      fail();
    }
  });
  reportStage("reset_database", "passed");
}

export function hostedSupabaseResetArguments(
  config: HostedProductionRecoveryConfig,
  rootCertificatePath: string,
): readonly string[] {
  return [
    supabaseCliEntrypoint,
    "db",
    "reset",
    "--db-url",
    verifiedSupabaseCliDatabaseUrl(config.directUrl, rootCertificatePath),
    "--no-seed",
    "--yes",
    // CI defaults to text output; request the structured error envelope explicitly.
    "--output-format",
    "json",
    "--workdir",
    repositoryRoot,
  ];
}

async function verifyStorageState(
  client: Client,
  expectedObjectCount: number,
): Promise<void> {
  const result = await client.query<{
    readonly bucket_names: readonly string[];
    readonly object_count: string;
  }>(
    `select
       coalesce(
         (select pg_catalog.array_agg(bucket.id order by bucket.id collate pg_catalog."C")
          from storage.buckets as bucket),
         array[]::text[]
       ) as bucket_names,
       (select pg_catalog.count(*)::text from storage.objects)
         as object_count`,
  );
  const row = result.rows[0];
  if (
    result.rows.length !== 1 ||
    JSON.stringify(row?.bucket_names) !==
      JSON.stringify(expectedStorageBucketNames()) ||
    row?.object_count !== String(expectedObjectCount)
  ) {
    fail();
  }
}

export async function verifyRecoveryIdentityIsEmpty(
  client: Client,
): Promise<void> {
  const result = await client.query<{
    readonly auth_identity_count: string;
    readonly auth_user_count: string;
    readonly provena_login_count: string;
  }>(
    `select
       (select pg_catalog.count(*)::text from auth.identities)
         as auth_identity_count,
       (select pg_catalog.count(*)::text from auth.users)
         as auth_user_count,
       (
         select pg_catalog.count(*)::text
         from pg_catalog.pg_roles as role_row
         where role_row.rolcanlogin
           and role_row.rolname ~ '^provena_'
       ) as provena_login_count`,
  );
  const row = result.rows[0];
  if (
    result.rows.length !== 1 ||
    row?.auth_identity_count !== "0" ||
    row.auth_user_count !== "0" ||
    row.provena_login_count !== "0"
  ) {
    fail();
  }
}

export function hostedRecoveryClientConfig(
  directUrl: string,
  applicationName: string,
): Readonly<ClientConfig> {
  return Object.freeze({
    application_name: applicationName,
    ...verifiedPostgresConnection(directUrl),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
}

async function withRecoveryDatabase<T>(
  config: HostedProductionRecoveryConfig,
  applicationName: string,
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client(
    hostedRecoveryClientConfig(config.directUrl, applicationName),
  );
  try {
    await client.connect();
    return await operation(client);
  } finally {
    await client.end();
  }
}

async function readVerifiedClassification(
  client: Client,
): Promise<VerifiedDatabaseClassification> {
  return verifyDatabaseBackupClassification(
    readProductionBackupClassification(),
    await readDatabaseTableInventory(client),
  );
}

async function verifyCleanHostedRecoveryTarget(
  config: HostedProductionRecoveryConfig,
  inventory: readonly MigrationFile[],
): Promise<void> {
  reportStage("verify_clean_target", "started");
  await withRecoveryDatabase(
    config,
    "provena_hosted_recovery_clean_check",
    async (client) => {
      await verifyHostedMigrationState(client, inventory);
      const classification = await readVerifiedClassification(client);
      const counts = await readProductionBackupRowCounts(
        client,
        classification.exportedTables,
      );
      if (Object.values(counts).some((count) => count !== "0")) fail();
      await verifyRecoveryIdentityIsEmpty(client);
      await verifyStorageState(client, 0);
    },
  );
  reportStage("verify_clean_target", "passed");
}

async function restoreHostedRecoveryData(
  config: HostedProductionRecoveryConfig,
  bundleRoot: string,
  manifest: ProductionBackupManifest,
  runner: CommandRunner,
): Promise<void> {
  reportStage("create_auth_placeholders", "started");
  const boundAuthUserIds = await readBoundAuthUserIds(bundleRoot, manifest);
  await withRecoveryDatabase(
    config,
    "provena_hosted_recovery_auth_placeholders",
    async (client) => {
      await createRecoveryAuthUserPlaceholders(client, boundAuthUserIds);
    },
  );
  reportStage("create_auth_placeholders", "passed");
  reportStage("restore_database", "started");
  checked(runner, "docker", ["pull", postgresDumpImage]);
  const environmentPath = writeHostedRestoreEnvironment(
    bundleRoot,
    config.directUrl,
  );
  try {
    await withRecoveryDatabase(
      config,
      "provena_hosted_recovery_archive",
      async (client) => {
        await withDeferredRecoveryForeignKeys(client, async () => {
          withSupabaseRootCertificateFile((rootCertificatePath) => {
            checked(
              runner,
              "docker",
              hostedPostgresRestoreArguments(bundleRoot, rootCertificatePath),
            );
          });
        });
      },
    );
  } finally {
    unlinkSync(environmentPath);
  }
  reportStage("restore_database", "passed");
  reportStage("clear_auth_placeholders", "started");
  await withRecoveryDatabase(
    config,
    "provena_hosted_recovery_auth_cleanup",
    async (client) => {
      await clearRecoveryAuthUserPlaceholders(client, boundAuthUserIds);
    },
  );
  reportStage("clear_auth_placeholders", "passed");
  reportStage("restore_storage", "started");
  restoreHostedRecoveryStorage(config, bundleRoot, manifest, runner);
  reportStage("restore_storage", "passed");
}

async function verifyRestoredHostedRecoveryTarget(
  config: HostedProductionRecoveryConfig,
  inventory: readonly MigrationFile[],
  manifest: ProductionBackupManifest,
): Promise<number> {
  reportStage("verify_restored_target", "started");
  const exportedTables = await withRecoveryDatabase(
    config,
    "provena_hosted_recovery_readback",
    async (client) => {
      await verifyHostedMigrationState(client, inventory);
      await verifyProductionBackupSchema(client, manifest);
      const counts = await readProductionBackupRowCounts(
        client,
        manifest.database.exportedTables,
      );
      await verifyRecoveryIdentityIsEmpty(client);
      await verifyStorageState(
        client,
        manifest.storageBuckets.reduce(
          (count, bucket) => count + bucket.objects.length,
          0,
        ),
      );
      return Object.keys(counts).length;
    },
  );
  reportStage("verify_restored_target", "passed");
  return exportedTables;
}

const hostedRecoveryDependencies: HostedRecoveryDependencies = {
  readInventory: readCheckedMigrationInventory,
  resetTarget: resetHostedRecoveryTarget,
  restoreData: restoreHostedRecoveryData,
  verifyBundle: verifyProductionBackupBundle,
  verifyCleanTarget: verifyCleanHostedRecoveryTarget,
  verifyRestoredTarget: verifyRestoredHostedRecoveryTarget,
};

export async function restoreHostedProductionBackup(
  backupId: string,
  bundleRoot: string,
  confirmation: string,
  config: HostedProductionRecoveryConfig,
  runner: CommandRunner,
  dependencies: HostedRecoveryDependencies = hostedRecoveryDependencies,
): Promise<HostedProductionRecoverySummary> {
  const { inventory, manifest } = await preflightHostedProductionBackupRecovery(
    backupId,
    bundleRoot,
    confirmation,
    config,
    dependencies,
  );

  let mutationStarted = false;
  try {
    mutationStarted = true;
    await dependencies.resetTarget(config, runner);
    await dependencies.verifyCleanTarget(config, inventory);
    await dependencies.restoreData(config, bundleRoot, manifest, runner);
    const exportedTables = await dependencies.verifyRestoredTarget(
      config,
      inventory,
      manifest,
    );
    return {
      backupId,
      exportedTables,
      recoveryProjectRef: config.projectRef,
    };
  } finally {
    if (mutationStarted) {
      await dependencies.resetTarget(config, runner);
      await dependencies.verifyCleanTarget(config, inventory);
    }
  }
}

export async function cleanupHostedProductionBackupRecovery(
  confirmation: string,
  config: HostedProductionRecoveryConfig,
  runner: CommandRunner,
  dependencies: Pick<
    HostedRecoveryDependencies,
    "readInventory" | "resetTarget" | "verifyCleanTarget"
  > = hostedRecoveryDependencies,
): Promise<void> {
  if (
    !projectRefPattern.test(confirmation) ||
    confirmation !== config.projectRef
  ) {
    fail();
  }
  const inventory = await dependencies.readInventory();
  await dependencies.resetTarget(config, runner);
  await dependencies.verifyCleanTarget(config, inventory);
}

function normalizedArguments(arguments_: readonly string[]): readonly string[] {
  return arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
}

export async function runHostedProductionBackupRecoveryCli(
  arguments_: readonly string[],
  dependencies: HostedRecoveryCliDependencies,
): Promise<number> {
  const normalized = normalizedArguments(arguments_);
  const mode = normalized[0];
  const backupId = normalized[1];
  const bundleRoot = normalized[2];
  const confirmation = mode === "cleanup" ? normalized[1] : normalized[3];
  const restoreShape =
    (mode === "preflight" || mode === "restore") &&
    normalized.length === 4 &&
    backupId !== undefined &&
    isBackupId(backupId) &&
    bundleRoot !== undefined &&
    path.isAbsolute(bundleRoot) &&
    confirmation !== undefined &&
    projectRefPattern.test(confirmation);
  const cleanupShape =
    mode === "cleanup" &&
    normalized.length === 2 &&
    confirmation !== undefined &&
    projectRefPattern.test(confirmation);
  if (!restoreShape && !cleanupShape) {
    dependencies.stderr(
      "Usage: pnpm backup:production:restore:hosted -- <preflight|restore> <backup-id> <absolute-bundle-directory> <confirm-recovery-project-ref> | cleanup <confirm-recovery-project-ref>",
    );
    return 2;
  }

  try {
    const config = dependencies.loadConfig();
    if (confirmation !== config.projectRef) fail();
    if (mode === "cleanup") {
      await dependencies.cleanup(confirmation, config, dependencies.runner);
      dependencies.stdout("Hosted production recovery target cleanup passed.");
      return 0;
    }
    if (backupId === undefined || bundleRoot === undefined) fail();
    if (mode === "preflight") {
      await dependencies.preflight(backupId, bundleRoot, confirmation, config);
      dependencies.stdout(
        "Hosted production backup recovery preflight passed.",
      );
      return 0;
    }
    const summary = await dependencies.restore(
      backupId,
      bundleRoot,
      confirmation,
      config,
      dependencies.runner,
    );
    dependencies.stdout(
      `Hosted production backup recovery drill passed (${summary.exportedTables} exported tables).`,
    );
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
  void runHostedProductionBackupRecoveryCli(process.argv.slice(2), {
    cleanup: cleanupHostedProductionBackupRecovery,
    loadConfig: loadHostedProductionRecoveryConfig,
    preflight: preflightHostedProductionBackupRecovery,
    restore: restoreHostedProductionBackup,
    runner: systemCommandRunner(),
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
