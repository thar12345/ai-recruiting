import { statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { Client, type ClientConfig } from "pg";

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

const failureMessage = "Hosted production database recovery drill failed.";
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

function checked(
  runner: CommandRunner,
  command: string,
  arguments_: readonly string[],
): void {
  if (runner.run(command, arguments_).status !== 0) fail();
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
    classification.storageBuckets.length !== 0 ||
    manifest.storageBuckets.length !== 0 ||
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

async function resetHostedRecoveryTarget(
  config: HostedProductionRecoveryConfig,
  runner: CommandRunner,
): Promise<void> {
  withSupabaseRootCertificateFile((rootCertificatePath) => {
    checked(
      runner,
      process.execPath,
      hostedSupabaseResetArguments(config, rootCertificatePath),
    );
  });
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
    "--workdir",
    repositoryRoot,
  ];
}

async function verifyStorageIsEmpty(client: Client): Promise<void> {
  const result = await client.query<{
    readonly bucket_count: string;
    readonly object_count: string;
  }>(
    `select
       (select pg_catalog.count(*)::text from storage.buckets)
         as bucket_count,
       (select pg_catalog.count(*)::text from storage.objects)
         as object_count`,
  );
  const row = result.rows[0];
  if (
    result.rows.length !== 1 ||
    row?.bucket_count !== "0" ||
    row.object_count !== "0"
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
      await verifyStorageIsEmpty(client);
    },
  );
}

async function restoreHostedRecoveryData(
  config: HostedProductionRecoveryConfig,
  bundleRoot: string,
  manifest: ProductionBackupManifest,
  runner: CommandRunner,
): Promise<void> {
  const boundAuthUserIds = await readBoundAuthUserIds(bundleRoot, manifest);
  await withRecoveryDatabase(
    config,
    "provena_hosted_recovery_auth_placeholders",
    async (client) => {
      await createRecoveryAuthUserPlaceholders(client, boundAuthUserIds);
    },
  );
  checked(runner, "docker", ["pull", postgresDumpImage]);
  const environmentPath = writeHostedRestoreEnvironment(
    bundleRoot,
    config.directUrl,
  );
  try {
    withSupabaseRootCertificateFile((rootCertificatePath) => {
      checked(
        runner,
        "docker",
        hostedPostgresRestoreArguments(bundleRoot, rootCertificatePath),
      );
    });
  } finally {
    unlinkSync(environmentPath);
  }
  await withRecoveryDatabase(
    config,
    "provena_hosted_recovery_auth_cleanup",
    async (client) => {
      await clearRecoveryAuthUserPlaceholders(client, boundAuthUserIds);
    },
  );
}

async function verifyRestoredHostedRecoveryTarget(
  config: HostedProductionRecoveryConfig,
  inventory: readonly MigrationFile[],
  manifest: ProductionBackupManifest,
): Promise<number> {
  return withRecoveryDatabase(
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
      await verifyStorageIsEmpty(client);
      return Object.keys(counts).length;
    },
  );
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
        "Hosted production database recovery preflight passed.",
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
      `Hosted production database recovery drill passed (${summary.exportedTables} exported tables).`,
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
