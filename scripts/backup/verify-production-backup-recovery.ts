import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

import {
  loadProductionBackupDestinationConfig,
  type ProductionBackupDestinationConfig,
} from "../../packages/config/src/backup.js";
import {
  MAX_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
} from "../../packages/database/src/schema-compatibility.js";
import {
  readDatabaseTableInventory,
  readProductionBackupClassification,
  verifyDatabaseBackupClassification,
} from "./classification.js";
import {
  hashFile,
  isBackupId,
  parseProductionBackupCompletion,
  readBoundAuthUserIds,
  verifyProductionBackupBundle,
  type ProductionBackupCompletion,
  type ProductionBackupManifest,
} from "./manifest.js";
import {
  postgresDumpImage,
  systemCommandRunner,
  type CommandRunner,
} from "./create-production-backup.js";
import { readCheckedMigrationInventory } from "../database/checked-migration-inventory.js";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";
import { localSupabaseIdentity } from "../database/supabase-identity.js";

const failureMessage = "Production backup recovery verification failed.";
const databaseNamePattern = /^provena_recovery_[0-9a-f]{32}$/u;

export interface ProductionBackupRecoverySummary {
  readonly databaseRows: Readonly<Record<string, string>>;
  readonly storageFiles: number;
}

export interface ProductionBackupRecoveryFixtureExpectation {
  readonly legacyStrategyApproval?: {
    readonly approvedByMemberId: string;
    readonly id: string;
    readonly strategyId: string;
    readonly strategyVersionId: string;
  };
  readonly strategySubmissionBucket?: {
    readonly id: string;
    readonly submissionCount: number;
    readonly submissionPolicyId: string;
  };
}

interface CompletionVersion {
  readonly bytes: number;
  readonly versionId: string;
}

interface RecoveryCliDependencies {
  readonly loadConfig: () => ProductionBackupDestinationConfig;
  readonly runner: CommandRunner;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
  readonly verify: (
    backupId: string,
    config: ProductionBackupDestinationConfig,
    runner: CommandRunner,
  ) => Promise<ProductionBackupRecoverySummary>;
}

function fail(): never {
  throw new Error(failureMessage);
}

function checked(
  runner: CommandRunner,
  command: string,
  arguments_: readonly string[],
): string {
  const result = runner.run(command, arguments_);
  if (result.status !== 0) fail();
  return result.stdout;
}

function awsJson(
  runner: CommandRunner,
  arguments_: readonly string[],
): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      checked(runner, "aws", [
        "--no-cli-pager",
        ...arguments_,
        "--output",
        "json",
      ]),
    ) as unknown;
  } catch {
    fail();
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    fail();
  }
  return parsed as Record<string, unknown>;
}

function validateCaller(
  runner: CommandRunner,
  config: ProductionBackupDestinationConfig,
): string {
  const match = /^arn:aws:iam::([0-9]{12}):role\/(.+)$/u.exec(config.roleArn);
  const accountId = match?.[1];
  const roleName = match?.[2];
  if (accountId === undefined || roleName === undefined) fail();

  const identity = awsJson(runner, ["sts", "get-caller-identity"]);
  if (
    identity.Account !== accountId ||
    typeof identity.Arn !== "string" ||
    !identity.Arn.startsWith(
      `arn:aws:sts::${accountId}:assumed-role/${roleName}/`,
    )
  ) {
    fail();
  }
  return accountId;
}

function completionVersion(
  runner: CommandRunner,
  config: ProductionBackupDestinationConfig,
  accountId: string,
  completionKey: string,
): CompletionVersion {
  const listing = awsJson(runner, [
    "s3api",
    "list-object-versions",
    "--bucket",
    config.bucket,
    "--prefix",
    completionKey,
    "--max-keys",
    "2",
    "--expected-bucket-owner",
    accountId,
    "--region",
    config.region,
  ]);
  const versions = listing.Versions;
  const deleteMarkers = listing.DeleteMarkers;
  if (
    listing.IsTruncated !== false ||
    !Array.isArray(versions) ||
    versions.length !== 1 ||
    (deleteMarkers !== undefined &&
      (!Array.isArray(deleteMarkers) || deleteMarkers.length !== 0))
  ) {
    fail();
  }
  const version = versions[0];
  if (
    typeof version !== "object" ||
    version === null ||
    Array.isArray(version) ||
    version.Key !== completionKey ||
    version.IsLatest !== true ||
    !Number.isSafeInteger(version.Size) ||
    (version.Size as number) < 0 ||
    typeof version.VersionId !== "string" ||
    version.VersionId.length === 0 ||
    version.VersionId === "null"
  ) {
    fail();
  }
  return {
    bytes: version.Size as number,
    versionId: version.VersionId,
  };
}

function downloadVersion(
  runner: CommandRunner,
  config: ProductionBackupDestinationConfig,
  accountId: string,
  key: string,
  versionId: string,
  expectedBytes: number,
  destination: string,
): void {
  mkdirSync(path.dirname(destination), { mode: 0o700, recursive: true });
  const response = awsJson(runner, [
    "s3api",
    "get-object",
    "--bucket",
    config.bucket,
    "--key",
    key,
    "--version-id",
    versionId,
    "--checksum-mode",
    "ENABLED",
    "--expected-bucket-owner",
    accountId,
    "--region",
    config.region,
    destination,
  ]);
  if (
    response.ContentLength !== expectedBytes ||
    response.VersionId !== versionId ||
    response.ServerSideEncryption !== "aws:kms" ||
    response.SSEKMSKeyId !== config.kmsKeyArn ||
    typeof response.ChecksumSHA256 !== "string" ||
    response.ChecksumSHA256.length === 0 ||
    statSync(destination).size !== expectedBytes
  ) {
    fail();
  }
}

function parseCompletionFile(filePath: string): ProductionBackupCompletion {
  try {
    return parseProductionBackupCompletion(
      JSON.parse(readFileSync(filePath, "utf8")) as unknown,
    );
  } catch {
    fail();
  }
}

function sameEvidence(
  completion: ProductionBackupCompletion,
  manifest: ProductionBackupManifest,
  manifestBytes: number,
): boolean {
  const expected = [
    ...manifest.files.map((file) => ({
      bytes: file.bytes,
      key: `${completion.runPrefix}/${file.path}`,
    })),
    { bytes: manifestBytes, key: completion.manifestKey },
  ].sort((left, right) =>
    left.key < right.key ? -1 : left.key > right.key ? 1 : 0,
  );
  return (
    expected.length === completion.objects.length &&
    expected.every(
      (record, index) =>
        record.bytes === completion.objects[index]?.bytes &&
        record.key === completion.objects[index]?.key,
    )
  );
}

export async function downloadProductionBackup(
  backupId: string,
  bundleRoot: string,
  config: ProductionBackupDestinationConfig,
  runner: CommandRunner,
): Promise<ProductionBackupManifest> {
  if (!isBackupId(backupId) || !path.isAbsolute(bundleRoot)) fail();
  const accountId = validateCaller(runner, config);
  const completionKey = `completions/${backupId}.json`;
  const completionEvidence = completionVersion(
    runner,
    config,
    accountId,
    completionKey,
  );
  const completionRoot = mkdtempSync(
    path.join(tmpdir(), "provena-backup-completion-"),
  );
  const completionPath = path.join(completionRoot, "completion.json");
  let completion: ProductionBackupCompletion;
  try {
    downloadVersion(
      runner,
      config,
      accountId,
      completionKey,
      completionEvidence.versionId,
      completionEvidence.bytes,
      completionPath,
    );
    completion = parseCompletionFile(completionPath);
  } finally {
    rmSync(completionRoot, { force: true, recursive: true });
  }
  if (completion.backupId !== backupId) fail();

  for (const object of completion.objects) {
    const relativePath = object.key.slice(completion.runPrefix.length + 1);
    downloadVersion(
      runner,
      config,
      accountId,
      object.key,
      object.versionId,
      object.bytes,
      path.join(bundleRoot, relativePath),
    );
  }

  const manifestPath = path.join(bundleRoot, "manifest.json");
  const manifestDigest = await hashFile(manifestPath);
  const manifest = await verifyProductionBackupBundle(bundleRoot);
  if (
    manifest.backupId !== completion.backupId ||
    manifest.appVersion !== completion.appVersion ||
    manifest.projectRef !== completion.projectRef ||
    manifest.schema.currentRevision !== completion.schemaRevision ||
    manifestDigest.sha256 !== completion.manifestSha256 ||
    !sameEvidence(completion, manifest, manifestDigest.bytes)
  ) {
    fail();
  }
  return manifest;
}

function recoveryDatabaseUrl(databaseName: string): string {
  if (!databaseNamePattern.test(databaseName)) fail();
  const connection = new URL(resolveLocalDatabaseConnectionUrl());
  connection.username = "supabase_admin";
  connection.pathname = `/${databaseName}`;
  return connection.toString();
}

function quotedDatabaseName(databaseName: string): string {
  if (!databaseNamePattern.test(databaseName)) fail();
  return `"${databaseName}"`;
}

interface RecoveryCatalogClient {
  readonly query: (statement: string) => Promise<unknown>;
}

export async function bootstrapManagedCatalogsForRecovery(
  client: RecoveryCatalogClient,
): Promise<void> {
  // A template0 database omits Supabase-managed schemas. Recovery needs only
  // the extension, key columns, and functions referenced by checked migrations.
  await client.query(
    "create extension if not exists pgcrypto with schema extensions",
  );
  await client.query("create schema auth authorization supabase_admin");
  await client.query("grant usage on schema auth to supabase_auth_admin");
  await client.query(`create table auth.users (
    id uuid not null,
    constraint users_pkey primary key (id)
  )`);
  await client.query("alter table auth.users owner to supabase_auth_admin");
  await client.query(`create table auth.identities (
    id text not null,
    constraint identities_pkey primary key (id)
  )`);
  await client.query(
    "alter table auth.identities owner to supabase_auth_admin",
  );
  await client.query(`create function auth.uid()
returns uuid
language sql
stable
as $function$
  select nullif(
    pg_catalog.current_setting('request.jwt.claim.sub', true),
    ''
  )::uuid
$function$`);
  await client.query("create schema storage authorization supabase_admin");
  await client.query(`create table storage.buckets (
    id text not null,
    name text not null,
    public boolean not null default false,
    file_size_limit bigint,
    allowed_mime_types text[],
    constraint buckets_pkey primary key (id),
    constraint buckets_name_key unique (name)
  )`);
  await client.query(`create table storage.objects (
    id uuid not null default pg_catalog.gen_random_uuid(),
    bucket_id text,
    name text,
    constraint objects_pkey primary key (id)
  )`);
  await client.query("alter table storage.objects enable row level security");
}

export async function createRecoveryAuthUserPlaceholders(
  client: Client,
  authUserIds: readonly string[],
): Promise<void> {
  if (authUserIds.length === 0) return;
  const inserted = await client.query(
    `insert into auth.users (id)
     select auth_user.id
     from pg_catalog.unnest($1::uuid[]) as auth_user(id)`,
    [authUserIds],
  );
  if (inserted.rowCount !== authUserIds.length) fail();
}

export async function clearRecoveryAuthUserPlaceholders(
  client: Client,
  authUserIds: readonly string[],
): Promise<void> {
  await client.query("begin");
  try {
    await client.query("set local role provena_migrator");
    const cleared = await client.query(
      `update app.members
       set auth_user_id = null
       where auth_user_id is not null`,
    );
    if (cleared.rowCount !== authUserIds.length) fail();

    const memberIsolation = await client.query<{
      readonly bound_member_count: string;
    }>(
      `select pg_catalog.count(*)::text as bound_member_count
       from app.members as member
       where member.auth_user_id is not null`,
    );
    if (
      memberIsolation.rows.length !== 1 ||
      memberIsolation.rows[0]?.bound_member_count !== "0"
    ) {
      fail();
    }

    await client.query("reset role");

    if (authUserIds.length > 0) {
      const removed = await client.query(
        `delete from auth.users
         where id = any($1::uuid[])`,
        [authUserIds],
      );
      if (removed.rowCount !== authUserIds.length) fail();
    }

    const isolation = await client.query<{
      readonly auth_identity_count: string;
      readonly auth_user_count: string;
    }>(
      `select
         (select pg_catalog.count(*)::text from auth.identities)
           as auth_identity_count,
         (select pg_catalog.count(*)::text from auth.users)
           as auth_user_count`,
    );
    const row = isolation.rows[0];
    if (
      isolation.rows.length !== 1 ||
      row?.auth_identity_count !== "0" ||
      row.auth_user_count !== "0"
    ) {
      fail();
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

export function postgresRestoreArguments(
  bundleRoot: string,
  databaseName: string,
): readonly string[] {
  if (!path.isAbsolute(bundleRoot) || !databaseNamePattern.test(databaseName)) {
    fail();
  }
  const owner = statSync(bundleRoot);
  return [
    "run",
    "--rm",
    "--user",
    `${owner.uid}:${owner.gid}`,
    "--network",
    localSupabaseIdentity.networkId,
    "--env-file",
    path.join(bundleRoot, "pg-restore.env"),
    "--volume",
    `${bundleRoot}:/backup:ro`,
    postgresDumpImage,
    "pg_restore",
    "--host",
    `supabase_db_${localSupabaseIdentity.projectId}`,
    "--port",
    "5432",
    "--username",
    "supabase_admin",
    "--dbname",
    databaseName,
    "--exit-on-error",
    "--single-transaction",
    "--data-only",
    "--schema",
    "app",
    "--no-owner",
    "--no-privileges",
    "/backup/database/app-data.dump",
  ];
}

function writeRestoreEnvironment(bundleRoot: string): string {
  const environmentPath = path.join(bundleRoot, "pg-restore.env");
  writeFileSync(
    environmentPath,
    "PGAPPNAME=provena_backup_recovery_verify\nPGCONNECT_TIMEOUT=10\nPGPASSWORD=postgres\nPGSSLMODE=disable\n",
    { encoding: "utf8", flag: "wx", mode: 0o600 },
  );
  return environmentPath;
}

export async function verifyProductionBackupSchema(
  client: Client,
  manifest: ProductionBackupManifest,
): Promise<void> {
  const state = await client.query<{
    readonly current_revision: string | null;
    readonly minimum_runtime_revision: string | null;
  }>(
    `select
       pg_catalog.max(revision.revision) as current_revision,
       pg_catalog.max(revision.minimum_runtime_revision)
         as minimum_runtime_revision
     from app.schema_revisions as revision`,
  );
  const row = state.rows[0];
  if (
    state.rows.length !== 1 ||
    row?.current_revision !== manifest.schema.currentRevision ||
    row.minimum_runtime_revision !== manifest.schema.minimumRuntimeRevision
  ) {
    fail();
  }

  const classified = verifyDatabaseBackupClassification(
    readProductionBackupClassification(),
    await readDatabaseTableInventory(client),
  );
  if (
    JSON.stringify(classified.exportedTables) !==
      JSON.stringify(manifest.database.exportedTables) ||
    JSON.stringify(classified.excludedTables) !==
      JSON.stringify(manifest.database.excludedTables)
  ) {
    fail();
  }
}

export async function readProductionBackupRowCounts(
  client: Client,
  tables: readonly string[],
): Promise<Readonly<Record<string, string>>> {
  const counts: Record<string, string> = Object.create(null) as Record<
    string,
    string
  >;
  for (const table of tables) {
    const [schema, name] = table.split(".");
    if (schema !== "app" || name === undefined) fail();
    const result = await client.query<{ readonly row_count: string }>(
      `select pg_catalog.count(*)::text as row_count from "app"."${name}"`,
    );
    const rowCount = result.rows[0]?.row_count;
    if (
      result.rows.length !== 1 ||
      typeof rowCount !== "string" ||
      !/^(0|[1-9][0-9]*)$/u.test(rowCount)
    ) {
      fail();
    }
    counts[table] = rowCount;
  }
  return Object.freeze(counts);
}

export async function restoreProductionBackupLocally(
  bundleRoot: string,
  manifest: ProductionBackupManifest,
  runner: CommandRunner,
  fixtureExpectation?: ProductionBackupRecoveryFixtureExpectation,
): Promise<ProductionBackupRecoverySummary> {
  if (
    !path.isAbsolute(bundleRoot) ||
    manifest.formatVersion !== 2 ||
    manifest.schema.currentRevision !== MAX_SCHEMA_REVISION ||
    manifest.schema.minimumRuntimeRevision !== MINIMUM_RUNTIME_SCHEMA_REVISION
  ) {
    fail();
  }
  const inventory = await readCheckedMigrationInventory();
  if (inventory.at(-1)?.version !== manifest.schema.currentRevision) fail();
  const boundAuthUserIds = await readBoundAuthUserIds(bundleRoot, manifest);

  const preparation = prepareLocalSupabaseSession();
  if ("failure" in preparation) fail();
  const databaseName = `provena_recovery_${randomUUID().replaceAll("-", "")}`;
  const admin = new Client({
    application_name: "provena_backup_recovery_admin",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  let adminConnected = false;
  let databaseCreated = false;
  let primaryFailure = false;
  let cleanupFailed = false;
  let summary: ProductionBackupRecoverySummary | undefined;
  try {
    const topology = await verifyLocalSupabaseTopology(
      preparation.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") fail();

    await admin.connect();
    adminConnected = true;
    await admin.query(
      `create database ${quotedDatabaseName(databaseName)} template template0`,
    );
    databaseCreated = true;

    const target = new Client({
      application_name: "provena_backup_recovery_target",
      connectionString: recoveryDatabaseUrl(databaseName),
      connectionTimeoutMillis: 10_000,
      query_timeout: 30_000,
    });
    try {
      await target.connect();
      await target.query("create schema extensions authorization postgres");
      await bootstrapManagedCatalogsForRecovery(target);
      for (const migration of inventory) {
        for (const statement of migration.statements) {
          await target.query(statement);
        }
      }
      await verifyProductionBackupSchema(target, manifest);
      await createRecoveryAuthUserPlaceholders(target, boundAuthUserIds);
    } finally {
      await target.end();
    }

    checked(runner, "docker", ["pull", postgresDumpImage]);
    const environmentPath = writeRestoreEnvironment(bundleRoot);
    try {
      checked(
        runner,
        "docker",
        postgresRestoreArguments(bundleRoot, databaseName),
      );
    } finally {
      unlinkSync(environmentPath);
    }

    const verification = new Client({
      application_name: "provena_backup_recovery_readback",
      connectionString: recoveryDatabaseUrl(databaseName),
      connectionTimeoutMillis: 10_000,
      query_timeout: 30_000,
    });
    try {
      await verification.connect();
      await clearRecoveryAuthUserPlaceholders(verification, boundAuthUserIds);
      await verifyProductionBackupSchema(verification, manifest);
      const databaseRows = await readProductionBackupRowCounts(
        verification,
        manifest.database.exportedTables,
      );
      if (fixtureExpectation?.strategySubmissionBucket !== undefined) {
        const expected = fixtureExpectation.strategySubmissionBucket;
        const bucket = await verification.query<{
          readonly submission_count: number;
          readonly submission_policy_id: string;
        }>(
          `select bucket.submission_count,
             bucket.submission_policy_id::text as submission_policy_id
           from app.strategy_ai_submission_buckets as bucket
           join app.strategy_ai_submission_policies as policy
             on policy.id = bucket.submission_policy_id
            and policy.capability = bucket.capability
           where bucket.id = $1::uuid`,
          [expected.id],
        );
        if (
          bucket.rows.length !== 1 ||
          bucket.rows[0]?.submission_count !== expected.submissionCount ||
          bucket.rows[0]?.submission_policy_id !== expected.submissionPolicyId
        ) {
          fail();
        }
      }
      if (fixtureExpectation?.legacyStrategyApproval !== undefined) {
        const expected = fixtureExpectation.legacyStrategyApproval;
        const approval = await verification.query<{
          readonly approval_schema_version: number;
          readonly approved_by_member_id: string;
          readonly company_id_is_null: boolean;
          readonly current_version_id: string | null;
          readonly latest_approved_version_id: string | null;
          readonly role_id_is_null: boolean;
          readonly strategy_content_checksum_is_null: boolean;
          readonly strategy_id_is_null: boolean;
          readonly strategy_version_id: string;
          readonly version_schema_version: number;
          readonly version_strategy_id: string;
        }>(
          `select approval.approval_schema_version,
             approval.approved_by_member_id::text as approved_by_member_id,
             approval.strategy_version_id::text as strategy_version_id,
             approval.strategy_id is null as strategy_id_is_null,
             approval.role_id is null as role_id_is_null,
             approval.company_id is null as company_id_is_null,
             approval.strategy_content_checksum is null
               as strategy_content_checksum_is_null,
             version_row.schema_version as version_schema_version,
             version_row.strategy_id::text as version_strategy_id,
             strategy.current_version_id::text as current_version_id,
             strategy.latest_approved_version_id::text
               as latest_approved_version_id
           from app.strategy_approvals as approval
           join app.strategy_versions as version_row
             on version_row.id = approval.strategy_version_id
           join app.strategies as strategy
             on strategy.id = version_row.strategy_id
           where approval.id = $1::uuid`,
          [expected.id],
        );
        const restored = approval.rows[0];
        if (
          approval.rows.length !== 1 ||
          restored?.approval_schema_version !== 1 ||
          restored.approved_by_member_id !== expected.approvedByMemberId ||
          restored.strategy_version_id !== expected.strategyVersionId ||
          !restored.strategy_id_is_null ||
          !restored.role_id_is_null ||
          !restored.company_id_is_null ||
          !restored.strategy_content_checksum_is_null ||
          restored.version_schema_version !== 1 ||
          restored.version_strategy_id !== expected.strategyId ||
          restored.current_version_id !== expected.strategyVersionId ||
          restored.latest_approved_version_id !== expected.strategyVersionId
        ) {
          fail();
        }
      }
      summary = {
        databaseRows,
        storageFiles: manifest.storageBuckets.reduce(
          (count, bucket) => count + bucket.objects.length,
          0,
        ),
      };
    } finally {
      await verification.end();
    }
  } catch {
    primaryFailure = true;
  } finally {
    if (databaseCreated && adminConnected) {
      try {
        await admin.query(
          `drop database ${quotedDatabaseName(databaseName)} with (force)`,
        );
      } catch {
        cleanupFailed = true;
      }
    }
    if (adminConnected) {
      try {
        await admin.end();
      } catch {
        cleanupFailed = true;
      }
    }
    try {
      const topology = await verifyLocalSupabaseTopology(
        preparation.session.runtime,
      );
      if (!("state" in topology) || topology.state !== "ready") {
        cleanupFailed = true;
      }
    } catch {
      cleanupFailed = true;
    }
    if (!preparation.session.dispose()) cleanupFailed = true;
  }
  if (cleanupFailed || primaryFailure || summary === undefined) fail();
  return summary;
}

export async function verifyProductionBackupRecovery(
  backupId: string,
  config: ProductionBackupDestinationConfig,
  runner: CommandRunner,
): Promise<ProductionBackupRecoverySummary> {
  if (!isBackupId(backupId)) fail();
  const temporaryRoot = mkdtempSync(
    path.join(tmpdir(), "provena-backup-recovery-"),
  );
  try {
    const bundleRoot = path.join(temporaryRoot, "bundle");
    const manifest = await downloadProductionBackup(
      backupId,
      bundleRoot,
      config,
      runner,
    );
    return await restoreProductionBackupLocally(bundleRoot, manifest, runner);
  } finally {
    rmSync(temporaryRoot, { force: true, recursive: true });
  }
}

export async function runProductionBackupRecoveryCli(
  arguments_: readonly string[],
  dependencies: RecoveryCliDependencies,
): Promise<number> {
  const normalized =
    arguments_[0] === "--" ? arguments_.slice(1) : [...arguments_];
  if (normalized.length !== 1 || normalized[0] === undefined) {
    dependencies.stderr("Usage: pnpm backup:production:verify -- <backup-id>");
    return 2;
  }
  try {
    const summary = await dependencies.verify(
      normalized[0],
      dependencies.loadConfig(),
      dependencies.runner,
    );
    dependencies.stdout(
      `Production backup recovery verification passed (${Object.keys(summary.databaseRows).length} database tables, ${summary.storageFiles} Storage files).`,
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
  void runProductionBackupRecoveryCli(process.argv.slice(2), {
    loadConfig: loadProductionBackupDestinationConfig,
    runner: systemCommandRunner(),
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
    verify: verifyProductionBackupRecovery,
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
