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

import {
  verifyEnrichmentRecoveryFixture,
  type EnrichmentRecoveryExpectation,
} from "./enrichment-recovery-fixture.js";
import {
  verifySourcingSearchRecoveryFixture,
  type SourcingSearchRecoveryExpectation,
} from "./sourcing-search-recovery-fixture.js";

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
  readonly modernStrategy?: ModernStrategyRecoveryFixtureExpectation;
  readonly enrichment?: EnrichmentRecoveryExpectation;
  readonly sourcingSearch?: SourcingSearchRecoveryExpectation;
}

export interface ModernStrategyRecoveryFixtureExpectation {
  readonly actorAuthUserId: string;
  readonly actorMemberId: string;
  readonly companyBrain: {
    readonly contentChecksum: string;
    readonly id: string;
    readonly itemContentChecksum: string;
    readonly itemId: string;
    readonly itemText: string;
    readonly lockVersion: string;
    readonly versionId: string;
  };
  readonly companyId: string;
  readonly companyName: string;
  readonly generation: {
    readonly aiRunId: string;
    readonly bucketDate: string;
    readonly bucketId: string;
    readonly correlationId: string;
    readonly coverageChecksum: string;
    readonly idempotencyKey: string;
    readonly inputManifestChecksum: string;
    readonly jobId: string;
    readonly outboxEventId: string;
    readonly providerResponseId: string;
    readonly workflowRunId: string;
  };
  readonly roleBrain: {
    readonly approvalCorrelationId: string;
    readonly approvalId: string;
    readonly contentChecksum: string;
    readonly id: string;
    readonly itemContentChecksum: string;
    readonly itemId: string;
    readonly itemText: string;
    readonly lockVersion: string;
    readonly versionId: string;
  };
  readonly roleId: string;
  readonly roleTitle: string;
  readonly strategy: {
    readonly appliedContentChecksum: string;
    readonly appliedGroundingChecksum: string;
    readonly appliedVersionId: string;
    readonly approvalId: string;
    readonly criteriaJson: unknown;
    readonly filtersJson: unknown;
    readonly generatedContentChecksum: string;
    readonly generatedGroundingChecksum: string;
    readonly generatedVersionId: string;
    readonly groundingJson: unknown;
    readonly id: string;
    readonly rootLockVersion: string;
  };
  readonly agent: {
    readonly aiRunId: string;
    readonly approvalCorrelationId: string;
    readonly approvalIdempotencyKey: string;
    readonly assistantMessage: string;
    readonly assistantMessageId: string;
    readonly bucketDate: string;
    readonly bucketId: string;
    readonly confirmCorrelationId: string;
    readonly confirmIdempotencyKey: string;
    readonly conversationId: string;
    readonly correlationId: string;
    readonly diffChecksum: string;
    readonly feedbackEventId: string;
    readonly historyManifestChecksum: string;
    readonly idempotencyKey: string;
    readonly inputCodePointCount: number;
    readonly inputEnvelopeChecksum: string;
    readonly inputUtf8ByteCount: number;
    readonly jobId: string;
    readonly memberMessage: string;
    readonly memberMessageContentChecksum: string;
    readonly memberMessageId: string;
    readonly outboxEventId: string;
    readonly proposalChecksum: string;
    readonly proposalId: string;
    readonly providerResponseId: string;
    readonly workflowRunId: string;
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

function safePostgresRestoreFailure(stderr: string | undefined): string {
  if (stderr === undefined) return "unclassified";
  const patterns: readonly [RegExp, string][] = [
    [
      /duplicate key value violates unique constraint "([a-z][a-z0-9_]{0,62})"/u,
      "duplicate-key",
    ],
    [
      /violates foreign key constraint "([a-z][a-z0-9_]{0,62})"/u,
      "foreign-key",
    ],
    [/violates check constraint "([a-z][a-z0-9_]{0,62})"/u, "check-constraint"],
    [/null value in column "([a-z][a-z0-9_]{0,62})"/u, "not-null"],
    [
      /permission denied for (?:table|schema) ([a-z][a-z0-9_]{0,62})/u,
      "permission-denied",
    ],
  ];
  for (const [pattern, category] of patterns) {
    const identifier = pattern.exec(stderr)?.[1];
    if (identifier !== undefined) return `${category}:${identifier}`;
  }
  if (stderr.includes("Evaluation delivery provenance is unavailable.")) {
    return "delivery-provenance-trigger";
  }
  return "unclassified";
}

function checked(
  runner: CommandRunner,
  command: string,
  arguments_: readonly string[],
): string {
  const result = runner.run(command, arguments_);
  if (result.status !== 0) {
    if (command === "docker" && arguments_.includes("pg_restore")) {
      console.error(
        `Production backup restore command failed: ${safePostgresRestoreFailure(result.stderr)}.`,
      );
    }
    fail();
  }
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

export async function verifyModernStrategyRecoveryReplays(
  client: Client,
  expected: ModernStrategyRecoveryFixtureExpectation,
): Promise<void> {
  await client.query("begin");
  try {
    await client.query("set local role provena_web");
    const generation = await client.query<{
      readonly attempt_number: number;
      readonly company_id: string | null;
      readonly correlation_id: string | null;
      readonly job_id: string | null;
      readonly outbox_event_id: string | null;
      readonly outcome: string;
      readonly replayed: boolean;
      readonly role_id: string | null;
      readonly strategy_id: string | null;
    }>(
      `select replay.outcome,replay.company_id::text,replay.role_id::text,
         replay.strategy_id::text,replay.job_id::text,
         replay.outbox_event_id::text,replay.correlation_id::text,
         replay.attempt_number,replay.replayed
       from private.request_strategy_generation(
         $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,null::uuid,0,
         $6::uuid,$7::uuid
       ) replay`,
      [
        expected.actorMemberId,
        expected.actorAuthUserId,
        expected.roleId,
        expected.roleBrain.versionId,
        expected.companyBrain.versionId,
        expected.generation.idempotencyKey,
        expected.generation.correlationId,
      ],
    );
    const generationReplay = generation.rows[0];
    if (
      generation.rows.length !== 1 ||
      generationReplay?.outcome !== "replayed" ||
      generationReplay.company_id !== expected.companyId ||
      generationReplay.role_id !== expected.roleId ||
      generationReplay.strategy_id !== expected.strategy.id ||
      generationReplay.job_id !== expected.generation.jobId ||
      generationReplay.outbox_event_id !== expected.generation.outboxEventId ||
      generationReplay.correlation_id !== expected.generation.correlationId ||
      generationReplay.attempt_number !== 1 ||
      generationReplay.replayed !== true
    ) {
      fail();
    }

    const agent = await client.query<{
      readonly attempt_number: number;
      readonly conversation_id: string | null;
      readonly job_id: string | null;
      readonly member_message_id: string | null;
      readonly outbox_event_id: string | null;
      readonly outcome: string;
      readonly replayed: boolean;
    }>(
      `select replay.outcome,replay.conversation_id::text,
         replay.member_message_id::text,replay.job_id::text,
         replay.outbox_event_id::text,replay.attempt_number,replay.replayed
       from private.submit_strategy_agent_message(
         $1::uuid,$2::uuid,$3::uuid,null::uuid,$4::uuid,$5::text,1,
         $6::uuid,$7::uuid,$8::text,$9::uuid,$10::uuid
       ) replay`,
      [
        expected.actorMemberId,
        expected.actorAuthUserId,
        expected.roleId,
        expected.strategy.generatedVersionId,
        expected.strategy.generatedContentChecksum,
        expected.roleBrain.versionId,
        expected.companyBrain.versionId,
        expected.agent.memberMessage,
        expected.agent.idempotencyKey,
        expected.agent.correlationId,
      ],
    );
    const agentReplay = agent.rows[0];
    if (
      agent.rows.length !== 1 ||
      agentReplay?.outcome !== "replayed" ||
      agentReplay.conversation_id !== expected.agent.conversationId ||
      agentReplay.member_message_id !== expected.agent.memberMessageId ||
      agentReplay.job_id !== expected.agent.jobId ||
      agentReplay.outbox_event_id !== expected.agent.outboxEventId ||
      agentReplay.attempt_number !== 1 ||
      agentReplay.replayed !== true
    ) {
      fail();
    }

    const confirmation = await client.query<{
      readonly content_checksum: string | null;
      readonly feedback_event_id: string | null;
      readonly grounding_checksum: string | null;
      readonly outcome: string;
      readonly proposal_id: string | null;
      readonly proposal_status: string | null;
      readonly replayed: boolean;
      readonly strategy_root_lock_version: string | null;
      readonly strategy_version_id: string | null;
      readonly strategy_version_number: number | null;
    }>(
      `select replay.outcome,replay.proposal_id::text,replay.proposal_status,
         replay.strategy_version_id::text,replay.strategy_version_number,
         replay.feedback_event_id::text,replay.content_checksum,
         replay.grounding_checksum,replay.strategy_root_lock_version::text,
         replay.replayed
       from private.confirm_strategy_change_proposal(
         $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::uuid,$7::text,1,
         false,$8::uuid,$9::uuid
       ) replay`,
      [
        expected.actorMemberId,
        expected.actorAuthUserId,
        expected.roleId,
        expected.agent.proposalId,
        expected.agent.proposalChecksum,
        expected.strategy.generatedVersionId,
        expected.strategy.generatedContentChecksum,
        expected.agent.confirmIdempotencyKey,
        expected.agent.confirmCorrelationId,
      ],
    );
    const confirmationReplay = confirmation.rows[0];
    if (
      confirmation.rows.length !== 1 ||
      confirmationReplay?.outcome !== "replayed" ||
      confirmationReplay.proposal_id !== expected.agent.proposalId ||
      confirmationReplay.proposal_status !== "confirmed" ||
      confirmationReplay.strategy_version_id !==
        expected.strategy.appliedVersionId ||
      confirmationReplay.strategy_version_number !== 2 ||
      confirmationReplay.feedback_event_id !== expected.agent.feedbackEventId ||
      confirmationReplay.content_checksum !==
        expected.strategy.appliedContentChecksum ||
      confirmationReplay.grounding_checksum !==
        expected.strategy.appliedGroundingChecksum ||
      confirmationReplay.strategy_root_lock_version !== "2" ||
      confirmationReplay.replayed !== true
    ) {
      fail();
    }

    const approval = await client.query<{
      readonly approval_id: string | null;
      readonly outcome: string;
      readonly replayed: boolean;
      readonly strategy_root_lock_version: string | null;
      readonly strategy_version_id: string | null;
      readonly strategy_version_number: number | null;
    }>(
      `select replay.outcome,replay.approval_id::text,
         replay.strategy_version_id::text,replay.strategy_version_number,
         replay.strategy_root_lock_version::text,replay.replayed
       from private.approve_strategy(
         $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,2,$6::uuid,$7::uuid
       ) replay`,
      [
        expected.actorMemberId,
        expected.actorAuthUserId,
        expected.roleId,
        expected.strategy.appliedVersionId,
        expected.strategy.appliedContentChecksum,
        expected.agent.approvalIdempotencyKey,
        expected.agent.approvalCorrelationId,
      ],
    );
    const approvalReplay = approval.rows[0];
    if (
      approval.rows.length !== 1 ||
      approvalReplay?.outcome !== "replayed" ||
      approvalReplay.approval_id !== expected.strategy.approvalId ||
      approvalReplay.strategy_version_id !==
        expected.strategy.appliedVersionId ||
      approvalReplay.strategy_version_number !== 2 ||
      approvalReplay.strategy_root_lock_version !==
        expected.strategy.rootLockVersion ||
      approvalReplay.replayed !== true
    ) {
      fail();
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

export async function verifyModernStrategyRecoveryFixture(
  client: Client,
  expected: ModernStrategyRecoveryFixtureExpectation,
): Promise<void> {
  const graph = await client.query<{
    readonly agent_job_valid: boolean;
    readonly audit_valid: boolean;
    readonly bucket_valid: boolean;
    readonly catalog_valid: boolean;
    readonly conversation_valid: boolean;
    readonly generation_job_valid: boolean;
    readonly idempotency_valid: boolean;
    readonly root_valid: boolean;
  }>(
    `with expected as (select $1::jsonb as value)
     select
       (
         select pg_catalog.count(*)=2 and pg_catalog.bool_and(
           prompt_row.activated_at is null
           and prompt_row.retired_at is null
           and prompt_row.provider='openai'
           and prompt_row.model_default='gpt-5.6-terra'
           and case prompt_row.id
             when 'a4000000-0000-4000-8000-000000000003'::uuid then
               prompt_row.capability='strategy_generation'
               and prompt_row.version_number=1
               and prompt_row.schema_hash=
                 'a7662c4217067e22b7e588efac3d2c17487bc9d988e4befb8654179f09b8cdcf'
             when 'a4000000-0000-4000-8000-000000000004'::uuid then
               prompt_row.capability='strategy_agent_response'
               and prompt_row.version_number=1
               and prompt_row.schema_hash=
                 'a7967de3bb009c137dcdf6a4365703eb455c72f512e16b12fa588508097d8395'
             else false
           end
         )
         from app.ai_prompt_versions prompt_row
         where prompt_row.id in (
           'a4000000-0000-4000-8000-000000000003'::uuid,
           'a4000000-0000-4000-8000-000000000004'::uuid
         )
       ) and (
         select pg_catalog.count(*)=2 and pg_catalog.bool_and(
           policy_row.activated_at is not null
           and policy_row.retired_at is null
           and policy_row.version_number=1
           and case policy_row.id
             when 'a4000000-0000-4000-8000-000000000001'::uuid then
               policy_row.capability='strategy_generation'
               and policy_row.daily_submission_limit=5
               and policy_row.definition_hash=
                 'f9bcf68aad03bcbd45f6d6c1b0f2f12130b6616929e344808b773a89ebfa4402'
             when 'a4000000-0000-4000-8000-000000000002'::uuid then
               policy_row.capability='strategy_agent_response'
               and policy_row.daily_submission_limit=25
               and policy_row.definition_hash=
                 '43c2bea7a63fe7ca1c5b9aba34bc0d94936b0117cb9f7f680b3328e640c6018a'
             else false
           end
         )
         from app.strategy_ai_submission_policies policy_row
         where policy_row.id in (
           'a4000000-0000-4000-8000-000000000001'::uuid,
           'a4000000-0000-4000-8000-000000000002'::uuid
         )
       ) as catalog_valid,
       exists (
         select 1
         from expected
         join app.roles role_row
           on role_row.id=(expected.value#>>'{roleId}')::uuid
         join app.companies company_row
           on company_row.id=(expected.value#>>'{companyId}')::uuid
           and company_row.id=role_row.company_id
         join app.role_brains role_brain_row
           on role_brain_row.id=(expected.value#>>'{roleBrain,id}')::uuid
           and role_brain_row.role_id=role_row.id
         join app.role_brain_versions role_version
           on role_version.id=(expected.value#>>'{roleBrain,versionId}')::uuid
           and role_version.role_brain_id=role_brain_row.id
         join app.role_brain_approvals role_approval
           on role_approval.id=(expected.value#>>'{roleBrain,approvalId}')::uuid
           and role_approval.role_brain_version_id=role_version.id
         join app.company_brains company_brain_row
           on company_brain_row.id=(expected.value#>>'{companyBrain,id}')::uuid
           and company_brain_row.company_id=company_row.id
         join app.company_brain_versions company_version
           on company_version.id=
             (expected.value#>>'{companyBrain,versionId}')::uuid
           and company_version.company_brain_id=company_brain_row.id
         join app.strategies strategy_row
           on strategy_row.id=(expected.value#>>'{strategy,id}')::uuid
           and strategy_row.role_id=role_row.id
           and strategy_row.company_id=company_row.id
         join app.strategy_versions generated_version
           on generated_version.id=
             (expected.value#>>'{strategy,generatedVersionId}')::uuid
           and generated_version.strategy_id=strategy_row.id
         join app.strategy_versions applied_version
           on applied_version.id=
             (expected.value#>>'{strategy,appliedVersionId}')::uuid
           and applied_version.strategy_id=strategy_row.id
         join app.strategy_approvals strategy_approval
           on strategy_approval.id=
             (expected.value#>>'{strategy,approvalId}')::uuid
           and strategy_approval.strategy_version_id=applied_version.id
         where role_row.status='active'
           and role_row.archived_at is null
           and role_row.activated_at is not null
           and company_row.status='active'
           and company_row.archived_at is null
           and role_brain_row.current_version_id=role_version.id
           and role_brain_row.latest_approved_version_id=role_version.id
           and role_brain_row.lock_version=
             (expected.value#>>'{roleBrain,lockVersion}')::bigint
           and role_version.schema_version=1
           and role_version.content_checksum=
             expected.value#>>'{roleBrain,contentChecksum}'
           and exists (
             select 1 from app.role_brain_items item_row
             where item_row.id=(expected.value#>>'{roleBrain,itemId}')::uuid
               and item_row.role_brain_version_id=role_version.id
               and item_row.stable_key='must_have:engineering'
               and item_row.section='must_have'
               and item_row.ordinal=0
               and item_row.origin_kind='human_authored'
               and item_row.created_by_member_id=
                 (expected.value#>>'{actorMemberId}')::uuid
               and item_row.display_text=expected.value#>>'{roleBrain,itemText}'
           )
           and role_approval.approved_by_member_id=
             (expected.value#>>'{actorMemberId}')::uuid
           and company_brain_row.current_version_id=company_version.id
           and company_brain_row.lock_version=
             (expected.value#>>'{companyBrain,lockVersion}')::bigint
           and company_version.schema_version=2
           and company_version.content_checksum=
             expected.value#>>'{companyBrain,contentChecksum}'
           and exists (
             select 1 from app.company_brain_items item_row
             where item_row.id=(expected.value#>>'{companyBrain,itemId}')::uuid
               and item_row.company_brain_version_id=company_version.id
               and item_row.stable_key='what_they_do:product'
               and item_row.section='what_they_do'
               and item_row.ordinal=0
               and item_row.origin_kind='human_authored'
               and item_row.created_by_member_id=
                 (expected.value#>>'{actorMemberId}')::uuid
               and item_row.display_text=
                 expected.value#>>'{companyBrain,itemText}'
           )
           and strategy_row.current_version_id=applied_version.id
           and strategy_row.latest_approved_version_id=applied_version.id
           and strategy_row.lock_version=
             (expected.value#>>'{strategy,rootLockVersion}')::bigint
           and generated_version.version_number=1
           and generated_version.parent_version_id is null
           and generated_version.schema_version=2
           and generated_version.source='brain_generated'
           and generated_version.creation_channel='brain_generation'
           and generated_version.ai_run_id=
             (expected.value#>>'{generation,aiRunId}')::uuid
           and generated_version.content_checksum=
             expected.value#>>'{strategy,generatedContentChecksum}'
           and generated_version.grounding_checksum=
             expected.value#>>'{strategy,generatedGroundingChecksum}'
           and applied_version.version_number=2
           and applied_version.parent_version_id=generated_version.id
           and applied_version.schema_version=2
           and applied_version.source='human_edit'
           and applied_version.creation_channel='agent_confirmed'
           and applied_version.ai_run_id=
             (expected.value#>>'{agent,aiRunId}')::uuid
           and applied_version.created_by_member_id=
             (expected.value#>>'{actorMemberId}')::uuid
           and applied_version.initiated_by_member_id=
             (expected.value#>>'{actorMemberId}')::uuid
           and applied_version.content_checksum=
             expected.value#>>'{strategy,appliedContentChecksum}'
           and applied_version.grounding_checksum=
             expected.value#>>'{strategy,appliedGroundingChecksum}'
           and applied_version.filters_json=expected.value#>'{strategy,filtersJson}'
           and strategy_approval.approval_schema_version=2
           and strategy_approval.strategy_id=strategy_row.id
           and strategy_approval.role_id=role_row.id
           and strategy_approval.company_id=company_row.id
           and strategy_approval.strategy_content_checksum=
             applied_version.content_checksum
           and strategy_approval.approved_by_member_id=
             (expected.value#>>'{actorMemberId}')::uuid
           and (select pg_catalog.count(*) from app.strategy_versions version_row
             where version_row.strategy_id=strategy_row.id)=2
           and (select pg_catalog.count(*) from app.strategy_criteria criterion_row
             where criterion_row.strategy_version_id in (
               generated_version.id,applied_version.id
             ))=2
           and (select pg_catalog.count(*)
             from app.strategy_content_sources source_row
             where source_row.strategy_version_id in (
               generated_version.id,applied_version.id
             ))=5
           and exists (
             select 1 from app.strategy_content_sources source_row
             where source_row.strategy_version_id=generated_version.id
               and source_row.block_kind='filter'
               and source_row.item_key='title'
               and source_row.source_ordinal=0
               and source_row.source_kind='role_brain_item'
               and source_row.role_brain_version_id=role_version.id
               and source_row.role_brain_item_id=
                 (expected.value#>>'{roleBrain,itemId}')::uuid
               and source_row.content_checksum=
                 expected.value#>>'{roleBrain,itemContentChecksum}'
           )
           and exists (
             select 1 from app.strategy_content_sources source_row
             where source_row.strategy_version_id=generated_version.id
               and source_row.block_kind='filter'
               and source_row.item_key='title'
               and source_row.source_ordinal=1
               and source_row.source_kind='company_brain_item'
               and source_row.company_brain_version_id=company_version.id
               and source_row.company_brain_item_id=
                 (expected.value#>>'{companyBrain,itemId}')::uuid
               and source_row.content_checksum=
                 expected.value#>>'{companyBrain,itemContentChecksum}'
           )
           and exists (
             select 1 from app.strategy_content_sources source_row
             where source_row.strategy_version_id=generated_version.id
               and source_row.block_kind='criterion'
               and source_row.item_key='engineering_fit'
               and source_row.source_ordinal=0
               and source_row.source_kind='role_brain_item'
               and source_row.role_brain_version_id=role_version.id
               and source_row.role_brain_item_id=
                 (expected.value#>>'{roleBrain,itemId}')::uuid
               and source_row.content_checksum=
                 expected.value#>>'{roleBrain,itemContentChecksum}'
           )
           and exists (
             select 1 from app.strategy_content_sources source_row
             where source_row.strategy_version_id=applied_version.id
               and source_row.block_kind='filter'
               and source_row.item_key='title'
               and source_row.source_ordinal=0
               and source_row.source_kind='member_message'
               and source_row.member_message_id=
                 (expected.value#>>'{agent,memberMessageId}')::uuid
               and source_row.content_checksum=
                 expected.value#>>'{agent,memberMessageContentChecksum}'
           )
           and exists (
             select 1 from app.strategy_content_sources source_row
             where source_row.strategy_version_id=applied_version.id
               and source_row.block_kind='criterion'
               and source_row.item_key='engineering_fit'
               and source_row.source_ordinal=0
               and source_row.source_kind='role_brain_item'
               and source_row.role_brain_version_id=role_version.id
               and source_row.role_brain_item_id=
                 (expected.value#>>'{roleBrain,itemId}')::uuid
               and source_row.content_checksum=
                 expected.value#>>'{roleBrain,itemContentChecksum}'
           )
       ) as root_valid,
       exists (
         select 1
         from expected
         join app.job_runs job_row
           on job_row.id=(expected.value#>>'{generation,jobId}')::uuid
         join app.strategy_generation_jobs detail_row
           on detail_row.job_run_id=job_row.id
         join app.outbox_events event_row
           on event_row.id=(expected.value#>>'{generation,outboxEventId}')::uuid
         join app.ai_runs run_row
           on run_row.id=(expected.value#>>'{generation,aiRunId}')::uuid
           and run_row.job_run_id=job_row.id
         where job_row.job_type='generate-strategy-v1'
           and job_row.workload_lane='bulk'
           and job_row.subject_type='strategy'
           and job_row.subject_id=(expected.value#>>'{strategy,id}')::uuid
           and job_row.status='succeeded'
           and job_row.attempt_number=1
           and job_row.execution_attempt_count=1
           and job_row.inngest_run_id=expected.value#>>'{generation,workflowRunId}'
           and job_row.correlation_id=
             (expected.value#>>'{generation,correlationId}')::uuid
           and job_row.workflow_outbox_event_id=event_row.id
           and detail_row.strategy_id=(expected.value#>>'{strategy,id}')::uuid
           and detail_row.role_id=(expected.value#>>'{roleId}')::uuid
           and detail_row.company_id=(expected.value#>>'{companyId}')::uuid
           and detail_row.base_strategy_version_id is null
           and detail_row.base_strategy_lock_version=0
           and detail_row.role_brain_id=
             (expected.value#>>'{roleBrain,id}')::uuid
           and detail_row.role_brain_version_id=
             (expected.value#>>'{roleBrain,versionId}')::uuid
           and detail_row.role_brain_content_checksum=
             expected.value#>>'{roleBrain,contentChecksum}'
           and detail_row.role_brain_lock_version=
             (expected.value#>>'{roleBrain,lockVersion}')::bigint
           and detail_row.company_brain_id=
             (expected.value#>>'{companyBrain,id}')::uuid
           and detail_row.company_brain_version_id=
             (expected.value#>>'{companyBrain,versionId}')::uuid
           and detail_row.company_brain_content_checksum=
             expected.value#>>'{companyBrain,contentChecksum}'
           and detail_row.company_brain_lock_version=
             (expected.value#>>'{companyBrain,lockVersion}')::bigint
           and detail_row.requester_member_id=
             (expected.value#>>'{actorMemberId}')::uuid
           and detail_row.prompt_version_id=
             'a4000000-0000-4000-8000-000000000003'::uuid
           and detail_row.prompt_schema_hash=
             'a7662c4217067e22b7e588efac3d2c17487bc9d988e4befb8654179f09b8cdcf'
           and detail_row.submission_policy_id=
             'a4000000-0000-4000-8000-000000000001'::uuid
           and detail_row.initial_outbox_event_id=event_row.id
           and detail_row.coverage_checksum=
             expected.value#>>'{generation,coverageChecksum}'
           and detail_row.input_manifest_checksum=
             expected.value#>>'{generation,inputManifestChecksum}'
           and detail_row.result_strategy_version_id=
             (expected.value#>>'{strategy,generatedVersionId}')::uuid
           and event_row.aggregate_type='strategy'
           and event_row.aggregate_id=(expected.value#>>'{strategy,id}')::uuid
           and event_row.event_type='provena/strategy.generate.requested.v1'
           and event_row.status='succeeded'
           and event_row.correlation_id=job_row.correlation_id
           and event_row.causation_id is null
           and event_row.payload_json=pg_catalog.jsonb_build_object(
             'schemaVersion',1,'recordId',job_row.id,
             'outboxEventId',event_row.id,
             'companyId',(expected.value#>>'{companyId}')::uuid,
             'roleId',(expected.value#>>'{roleId}')::uuid,
             'candidacyId',null,'correlationId',job_row.correlation_id,
             'causationId',null
           )
           and run_row.capability='strategy_generation'
           and run_row.prompt_version_id=detail_row.prompt_version_id
           and run_row.provider='openai'
           and run_row.model='gpt-5.6-terra'
           and run_row.status='succeeded'
           and run_row.execution_attempt_number=1
           and run_row.input_token_count=10
           and run_row.output_token_count=20
           and run_row.total_token_count=30
           and run_row.provider_response_id=
             expected.value#>>'{generation,providerResponseId}'
           and (select pg_catalog.count(*) from app.ai_run_sources source_row
             where source_row.ai_run_id=run_row.id)=2
           and exists (
             select 1 from app.ai_run_sources source_row
             where source_row.ai_run_id=run_row.id and source_row.ordinal=0
               and source_row.source_type='role_brain_version'
               and source_row.source_id=
                 (expected.value#>>'{roleBrain,versionId}')::uuid
               and source_row.content_checksum=
                 expected.value#>>'{roleBrain,contentChecksum}'
               and source_row.source_label='role_brain'
           )
           and exists (
             select 1 from app.ai_run_sources source_row
             where source_row.ai_run_id=run_row.id and source_row.ordinal=1
               and source_row.source_type='company_brain_version'
               and source_row.source_id=
                 (expected.value#>>'{companyBrain,versionId}')::uuid
               and source_row.content_checksum=
                 expected.value#>>'{companyBrain,contentChecksum}'
               and source_row.source_label='company_brain'
           )
       ) and (
         select pg_catalog.count(*)=1 from app.job_runs job_row,expected
         where job_row.subject_type='strategy'
           and job_row.subject_id=(expected.value#>>'{strategy,id}')::uuid
           and job_row.job_type='generate-strategy-v1'
       ) as generation_job_valid,
       exists (
         select 1
         from expected
         join app.job_runs job_row
           on job_row.id=(expected.value#>>'{agent,jobId}')::uuid
         join app.strategy_agent_turns turn_row
           on turn_row.job_run_id=job_row.id
         join app.outbox_events event_row
           on event_row.id=(expected.value#>>'{agent,outboxEventId}')::uuid
         join app.ai_runs run_row
           on run_row.id=(expected.value#>>'{agent,aiRunId}')::uuid
           and run_row.job_run_id=job_row.id
         where job_row.job_type='respond-to-strategy-message-v1'
           and job_row.workload_lane='interactive'
           and job_row.subject_type='strategy'
           and job_row.subject_id=(expected.value#>>'{strategy,id}')::uuid
           and job_row.status='succeeded'
           and job_row.attempt_number=1
           and job_row.execution_attempt_count=1
           and job_row.inngest_run_id=expected.value#>>'{agent,workflowRunId}'
           and job_row.correlation_id=
             (expected.value#>>'{agent,correlationId}')::uuid
           and job_row.workflow_outbox_event_id=event_row.id
           and event_row.aggregate_type='strategy'
           and event_row.aggregate_id=(expected.value#>>'{strategy,id}')::uuid
           and event_row.event_type=
             'provena/strategy-agent.respond.requested.v1'
           and event_row.status='succeeded'
           and event_row.correlation_id=job_row.correlation_id
           and event_row.causation_id=
             (expected.value#>>'{agent,memberMessageId}')::uuid
           and event_row.payload_json=pg_catalog.jsonb_build_object(
             'schemaVersion',1,'recordId',job_row.id,
             'outboxEventId',event_row.id,
             'companyId',(expected.value#>>'{companyId}')::uuid,
             'roleId',(expected.value#>>'{roleId}')::uuid,
             'candidacyId',null,'correlationId',job_row.correlation_id,
             'causationId',(expected.value#>>'{agent,memberMessageId}')::uuid
           )
           and run_row.capability='strategy_agent_response'
           and run_row.prompt_version_id=
             'a4000000-0000-4000-8000-000000000004'::uuid
           and run_row.provider='openai'
           and run_row.model='gpt-5.6-terra'
           and run_row.status='succeeded'
           and run_row.execution_attempt_number=1
           and run_row.input_token_count=11
           and run_row.output_token_count=13
           and run_row.total_token_count=24
           and run_row.provider_response_id=
             expected.value#>>'{agent,providerResponseId}'
           and (select pg_catalog.count(*) from app.ai_run_sources source_row
             where source_row.ai_run_id=run_row.id)=3
           and exists (
             select 1 from app.ai_run_sources source_row
             where source_row.ai_run_id=run_row.id and source_row.ordinal=0
               and source_row.source_type='role_brain_version'
               and source_row.source_id=
                 (expected.value#>>'{roleBrain,versionId}')::uuid
               and source_row.content_checksum=
                 expected.value#>>'{roleBrain,contentChecksum}'
           )
           and exists (
             select 1 from app.ai_run_sources source_row
             where source_row.ai_run_id=run_row.id and source_row.ordinal=1
               and source_row.source_type='company_brain_version'
               and source_row.source_id=
                 (expected.value#>>'{companyBrain,versionId}')::uuid
               and source_row.content_checksum=
                 expected.value#>>'{companyBrain,contentChecksum}'
           )
           and exists (
             select 1 from app.ai_run_sources source_row
             where source_row.ai_run_id=run_row.id and source_row.ordinal=2
               and source_row.source_type='strategy_agent_turn_history'
               and source_row.source_id=turn_row.job_run_id
               and source_row.content_checksum=
                 expected.value#>>'{agent,historyManifestChecksum}'
               and source_row.source_label='strategy_agent_history'
           )
       ) and (
         select pg_catalog.count(*)=1 from app.job_runs job_row,expected
         where job_row.subject_type='strategy'
           and job_row.subject_id=(expected.value#>>'{strategy,id}')::uuid
           and job_row.job_type='respond-to-strategy-message-v1'
       ) as agent_job_valid,
       exists (
         select 1
         from expected
         join app.strategy_conversations conversation_row
           on conversation_row.id=
             (expected.value#>>'{agent,conversationId}')::uuid
         join app.strategy_agent_turns turn_row
           on turn_row.job_run_id=(expected.value#>>'{agent,jobId}')::uuid
           and turn_row.conversation_id=conversation_row.id
         join app.strategy_messages member_message
           on member_message.id=
             (expected.value#>>'{agent,memberMessageId}')::uuid
           and member_message.conversation_id=conversation_row.id
         join app.strategy_messages assistant_message
           on assistant_message.id=
             (expected.value#>>'{agent,assistantMessageId}')::uuid
           and assistant_message.conversation_id=conversation_row.id
         join app.strategy_change_proposals proposal_row
           on proposal_row.id=(expected.value#>>'{agent,proposalId}')::uuid
           and proposal_row.strategy_agent_turn_id=turn_row.job_run_id
         join app.feedback_events feedback_row
           on feedback_row.id=(expected.value#>>'{agent,feedbackEventId}')::uuid
         where conversation_row.strategy_id=
             (expected.value#>>'{strategy,id}')::uuid
           and conversation_row.role_id=(expected.value#>>'{roleId}')::uuid
           and conversation_row.company_id=(expected.value#>>'{companyId}')::uuid
           and conversation_row.created_by_member_id=
             (expected.value#>>'{actorMemberId}')::uuid
           and member_message.sequence_number=1
           and member_message.message_role='member'
           and member_message.member_id=
             (expected.value#>>'{actorMemberId}')::uuid
           and member_message.content=expected.value#>>'{agent,memberMessage}'
           and assistant_message.sequence_number=2
           and assistant_message.message_role='assistant'
           and assistant_message.ai_run_id=
             (expected.value#>>'{agent,aiRunId}')::uuid
           and assistant_message.assistant_kind='proposed_change'
           and assistant_message.content=expected.value#>>'{agent,assistantMessage}'
           and turn_row.strategy_id=(expected.value#>>'{strategy,id}')::uuid
           and turn_row.role_id=(expected.value#>>'{roleId}')::uuid
           and turn_row.company_id=(expected.value#>>'{companyId}')::uuid
           and turn_row.member_message_id=member_message.id
           and turn_row.base_strategy_version_id=
             (expected.value#>>'{strategy,generatedVersionId}')::uuid
           and turn_row.base_strategy_content_checksum=
             expected.value#>>'{strategy,generatedContentChecksum}'
           and turn_row.base_strategy_grounding_checksum=
             expected.value#>>'{strategy,generatedGroundingChecksum}'
           and turn_row.base_strategy_lock_version=1
           and turn_row.role_brain_id=
             (expected.value#>>'{roleBrain,id}')::uuid
           and turn_row.role_brain_version_id=
             (expected.value#>>'{roleBrain,versionId}')::uuid
           and turn_row.role_brain_content_checksum=
             expected.value#>>'{roleBrain,contentChecksum}'
           and turn_row.role_brain_lock_version=
             (expected.value#>>'{roleBrain,lockVersion}')::bigint
           and turn_row.company_brain_id=
             (expected.value#>>'{companyBrain,id}')::uuid
           and turn_row.company_brain_version_id=
             (expected.value#>>'{companyBrain,versionId}')::uuid
           and turn_row.company_brain_content_checksum=
             expected.value#>>'{companyBrain,contentChecksum}'
           and turn_row.company_brain_lock_version=
             (expected.value#>>'{companyBrain,lockVersion}')::bigint
           and turn_row.message_history_through_sequence_number=1
           and turn_row.strategy_history_through_version_number=1
           and turn_row.input_as_of_date=
             (expected.value#>>'{agent,bucketDate}')::date
           and turn_row.input_company_name=expected.value#>>'{companyName}'
           and turn_row.input_role_title=expected.value#>>'{roleTitle}'
           and turn_row.prompt_version_id=
             'a4000000-0000-4000-8000-000000000004'::uuid
           and turn_row.prompt_schema_hash=
             'a7967de3bb009c137dcdf6a4365703eb455c72f512e16b12fa588508097d8395'
           and turn_row.submission_policy_id=
             'a4000000-0000-4000-8000-000000000002'::uuid
           and turn_row.history_manifest_checksum=
             expected.value#>>'{agent,historyManifestChecksum}'
           and turn_row.input_envelope_checksum=
             expected.value#>>'{agent,inputEnvelopeChecksum}'
           and turn_row.input_utf8_byte_count=
             (expected.value#>>'{agent,inputUtf8ByteCount}')::integer
           and turn_row.input_code_point_count=
             (expected.value#>>'{agent,inputCodePointCount}')::integer
           and turn_row.requester_member_id=
             (expected.value#>>'{actorMemberId}')::uuid
           and turn_row.initial_outbox_event_id=
             (expected.value#>>'{agent,outboxEventId}')::uuid
           and turn_row.predecessor_job_run_id is null
           and turn_row.result_assistant_message_id=assistant_message.id
           and turn_row.result_proposal_id=proposal_row.id
           and proposal_row.conversation_id=conversation_row.id
           and proposal_row.strategy_id=(expected.value#>>'{strategy,id}')::uuid
           and proposal_row.member_message_id=member_message.id
           and proposal_row.assistant_message_id=assistant_message.id
           and proposal_row.ai_run_id=(expected.value#>>'{agent,aiRunId}')::uuid
           and proposal_row.base_strategy_version_id=
             (expected.value#>>'{strategy,generatedVersionId}')::uuid
           and proposal_row.base_strategy_content_checksum=
             expected.value#>>'{strategy,generatedContentChecksum}'
           and proposal_row.base_strategy_grounding_checksum=
             expected.value#>>'{strategy,generatedGroundingChecksum}'
           and proposal_row.base_strategy_lock_version=1
           and proposal_row.proposal_schema_version=1
           and proposal_row.changed_blocks=array['filters']::text[]
           and proposal_row.proposed_filters_json=
             expected.value#>'{strategy,filtersJson}'
           and proposal_row.proposed_criteria_json is null
           and proposal_row.diff_checksum=expected.value#>>'{agent,diffChecksum}'
           and proposal_row.readable_diff_json=pg_catalog.jsonb_build_object(
             'schemaVersion',1,'changedBlocks',
             pg_catalog.jsonb_build_array('filters')
           )
           and proposal_row.proposal_checksum=
             expected.value#>>'{agent,proposalChecksum}'
           and proposal_row.requires_warning_acknowledgement=false
           and proposal_row.status='confirmed'
           and proposal_row.resolution_code='member_confirmed'
           and proposal_row.resolved_by_member_id=
             (expected.value#>>'{actorMemberId}')::uuid
           and proposal_row.resolved_at is not null
           and proposal_row.applied_strategy_version_id=
             (expected.value#>>'{strategy,appliedVersionId}')::uuid
           and proposal_row.feedback_event_id=feedback_row.id
           and feedback_row.company_id=(expected.value#>>'{companyId}')::uuid
           and feedback_row.role_id=(expected.value#>>'{roleId}')::uuid
           and feedback_row.strategy_version_id=
             (expected.value#>>'{strategy,appliedVersionId}')::uuid
           and feedback_row.kind='strategy_edit'
           and feedback_row.reason_text=expected.value#>>'{agent,memberMessage}'
           and feedback_row.actor_kind='member'
           and feedback_row.actor_member_id=
             (expected.value#>>'{actorMemberId}')::uuid
           and feedback_row.source_type='strategy_agent_confirmation'
           and feedback_row.source_id=proposal_row.id
           and feedback_row.strategy_edit_schema_version=1
           and (select pg_catalog.count(*) from app.strategy_messages message_row
             where message_row.conversation_id=conversation_row.id)=2
           and (select pg_catalog.count(*)
             from app.strategy_change_proposals scoped_proposal
             where scoped_proposal.conversation_id=conversation_row.id)=1
           and (select pg_catalog.count(*) from app.strategy_message_sources source_row
             where source_row.strategy_agent_turn_id=turn_row.job_run_id)=1
           and exists (
             select 1 from app.strategy_message_sources source_row
             where source_row.strategy_agent_turn_id=turn_row.job_run_id
               and source_row.assistant_message_id=assistant_message.id
               and source_row.claim_key='member_request'
               and source_row.source_ordinal=0
               and source_row.source_kind='member_message'
               and source_row.member_message_id=member_message.id
               and source_row.content_checksum=
                 expected.value#>>'{agent,memberMessageContentChecksum}'
           )
       ) as conversation_valid,
       (
         select pg_catalog.count(*)=2
         from app.strategy_ai_submission_buckets bucket_row,expected
         where bucket_row.member_id=(expected.value#>>'{actorMemberId}')::uuid
           and bucket_row.role_id=(expected.value#>>'{roleId}')::uuid
           and bucket_row.company_id=(expected.value#>>'{companyId}')::uuid
       ) and exists (
         select 1 from app.strategy_ai_submission_buckets bucket_row,expected
         where bucket_row.id=(expected.value#>>'{generation,bucketId}')::uuid
           and bucket_row.capability='strategy_generation'
           and bucket_row.member_id=(expected.value#>>'{actorMemberId}')::uuid
           and bucket_row.role_id=(expected.value#>>'{roleId}')::uuid
           and bucket_row.company_id=(expected.value#>>'{companyId}')::uuid
           and bucket_row.bucket_date=
             (expected.value#>>'{generation,bucketDate}')::date
           and bucket_row.submission_policy_id=
             'a4000000-0000-4000-8000-000000000001'::uuid
           and bucket_row.submission_count=1
       ) and exists (
         select 1 from app.strategy_ai_submission_buckets bucket_row,expected
         where bucket_row.id=(expected.value#>>'{agent,bucketId}')::uuid
           and bucket_row.capability='strategy_agent_response'
           and bucket_row.member_id=(expected.value#>>'{actorMemberId}')::uuid
           and bucket_row.role_id=(expected.value#>>'{roleId}')::uuid
           and bucket_row.company_id=(expected.value#>>'{companyId}')::uuid
           and bucket_row.bucket_date=(expected.value#>>'{agent,bucketDate}')::date
           and bucket_row.submission_policy_id=
             'a4000000-0000-4000-8000-000000000002'::uuid
           and bucket_row.submission_count=1
       ) as bucket_valid,
       (
         select pg_catalog.count(*)=4
         from app.idempotency_records record_row,expected
         where record_row.idempotency_key=any(array[
           expected.value#>>'{generation,idempotencyKey}',
           expected.value#>>'{agent,idempotencyKey}',
           expected.value#>>'{agent,confirmIdempotencyKey}',
           expected.value#>>'{agent,approvalIdempotencyKey}'
         ]::text[])
       ) and exists (
         select 1 from app.idempotency_records record_row,expected
         where record_row.scope='strategy.generate:'
             ||(expected.value#>>'{actorMemberId}')||':'
             ||(expected.value#>>'{strategy,id}')
           and record_row.idempotency_key=
             expected.value#>>'{generation,idempotencyKey}'
           and record_row.status='completed'
           and record_row.resource_type='job_run'
           and record_row.resource_id=
             (expected.value#>>'{generation,jobId}')::uuid
           and record_row.response_json->>'outcome'='created'
       ) and exists (
         select 1 from app.idempotency_records record_row,expected
         where record_row.scope='strategy.agent_message:'
             ||(expected.value#>>'{actorMemberId}')||':'
             ||(expected.value#>>'{strategy,id}')
           and record_row.idempotency_key=expected.value#>>'{agent,idempotencyKey}'
           and record_row.status='completed'
           and record_row.resource_type='job_run'
           and record_row.resource_id=(expected.value#>>'{agent,jobId}')::uuid
           and record_row.response_json->>'outcome'='created'
       ) and exists (
         select 1 from app.idempotency_records record_row,expected
         where record_row.scope='strategy.proposal_confirm:'
             ||(expected.value#>>'{actorMemberId}')||':'
             ||(expected.value#>>'{agent,proposalId}')
           and record_row.idempotency_key=
             expected.value#>>'{agent,confirmIdempotencyKey}'
           and record_row.status='completed'
           and record_row.resource_type='strategy_change_proposal'
           and record_row.resource_id=(expected.value#>>'{agent,proposalId}')::uuid
           and record_row.response_json->>'outcome'='confirmed'
       ) and exists (
         select 1 from app.idempotency_records record_row,expected
         where record_row.scope='strategy.approve:'
             ||(expected.value#>>'{actorMemberId}')||':'
             ||(expected.value#>>'{strategy,id}')
           and record_row.idempotency_key=
             expected.value#>>'{agent,approvalIdempotencyKey}'
           and record_row.status='completed'
           and record_row.resource_type='strategy_approval'
           and record_row.resource_id=
             (expected.value#>>'{strategy,approvalId}')::uuid
           and record_row.response_json->>'outcome'='created'
       ) as idempotency_valid,
       (
         -- Seven, not six: approving the Role Brain also asks for the Role's
         -- first sequence, and that request audits itself under the approval's
         -- own correlation id.
         select pg_catalog.count(*)=7
         from app.audit_events audit_row,expected
         where audit_row.correlation_id=any(array[
           (expected.value#>>'{roleBrain,approvalCorrelationId}')::uuid,
           (expected.value#>>'{generation,correlationId}')::uuid,
           (expected.value#>>'{agent,correlationId}')::uuid,
           (expected.value#>>'{agent,confirmCorrelationId}')::uuid,
           (expected.value#>>'{agent,approvalCorrelationId}')::uuid
         ]::uuid[])
       ) and exists (
         select 1 from app.audit_events audit_row,expected
         where audit_row.action='role_brain.approved'
           and audit_row.resource_type='role_brain_version'
           and audit_row.resource_id=
             (expected.value#>>'{roleBrain,versionId}')::uuid
           and audit_row.actor_kind='member'
           and audit_row.member_id=(expected.value#>>'{actorMemberId}')::uuid
           and audit_row.correlation_id=
             (expected.value#>>'{roleBrain,approvalCorrelationId}')::uuid
       ) and exists (
         select 1 from app.audit_events audit_row,expected
         where audit_row.action='campaign.copy_draft_requested'
           and audit_row.resource_type='campaign_copy_draft'
           and audit_row.actor_kind='member'
           and audit_row.member_id=(expected.value#>>'{actorMemberId}')::uuid
           and audit_row.correlation_id=
             (expected.value#>>'{roleBrain,approvalCorrelationId}')::uuid
       ) and exists (
         select 1 from app.audit_events audit_row,expected
         where audit_row.action='strategy.generation_requested'
           and audit_row.resource_type='job_run'
           and audit_row.resource_id=(expected.value#>>'{generation,jobId}')::uuid
           and audit_row.actor_kind='member'
           and audit_row.member_id=(expected.value#>>'{actorMemberId}')::uuid
           and audit_row.request_id=
             (expected.value#>>'{generation,idempotencyKey}')::uuid
           and audit_row.correlation_id=
             (expected.value#>>'{generation,correlationId}')::uuid
       ) and exists (
         select 1 from app.audit_events audit_row,expected
         where audit_row.action='strategy.generation_completed'
           and audit_row.resource_type='strategy_version'
           and audit_row.resource_id=
             (expected.value#>>'{strategy,generatedVersionId}')::uuid
           and audit_row.actor_kind='system'
           and audit_row.member_id is null
           and audit_row.request_id is null
           and audit_row.correlation_id=
             (expected.value#>>'{generation,correlationId}')::uuid
       ) and exists (
         select 1 from app.audit_events audit_row,expected
         where audit_row.action='strategy.agent_message_requested'
           and audit_row.resource_type='job_run'
           and audit_row.resource_id=(expected.value#>>'{agent,jobId}')::uuid
           and audit_row.actor_kind='member'
           and audit_row.member_id=(expected.value#>>'{actorMemberId}')::uuid
           and audit_row.request_id=(expected.value#>>'{agent,idempotencyKey}')::uuid
           and audit_row.correlation_id=
             (expected.value#>>'{agent,correlationId}')::uuid
       ) and exists (
         select 1 from app.audit_events audit_row,expected
         where audit_row.action='strategy.proposal_confirmed'
           and audit_row.resource_type='strategy_change_proposal'
           and audit_row.resource_id=(expected.value#>>'{agent,proposalId}')::uuid
           and audit_row.actor_kind='member'
           and audit_row.member_id=(expected.value#>>'{actorMemberId}')::uuid
           and audit_row.request_id=
             (expected.value#>>'{agent,confirmIdempotencyKey}')::uuid
           and audit_row.correlation_id=
             (expected.value#>>'{agent,confirmCorrelationId}')::uuid
       ) and exists (
         select 1 from app.audit_events audit_row,expected
         where audit_row.action='strategy.approved'
           and audit_row.resource_type='strategy_approval'
           and audit_row.resource_id=
             (expected.value#>>'{strategy,approvalId}')::uuid
           and audit_row.actor_kind='member'
           and audit_row.member_id=(expected.value#>>'{actorMemberId}')::uuid
           and audit_row.request_id=
             (expected.value#>>'{agent,approvalIdempotencyKey}')::uuid
           and audit_row.correlation_id=
             (expected.value#>>'{agent,approvalCorrelationId}')::uuid
       ) as audit_valid`,
    [JSON.stringify(expected)],
  );
  const restored = graph.rows[0];
  if (
    graph.rows.length !== 1 ||
    restored?.catalog_valid !== true ||
    restored.root_valid !== true ||
    restored.generation_job_valid !== true ||
    restored.agent_job_valid !== true ||
    restored.conversation_valid !== true ||
    restored.bucket_valid !== true ||
    restored.idempotency_valid !== true ||
    restored.audit_valid !== true
  ) {
    fail();
  }

  await client.query("begin transaction read only");
  try {
    await client.query("set local role provena_worker");
    const readiness = await client.query<{
      readonly approval_id: string | null;
      readonly company_brain_version_id: string | null;
      readonly company_id: string | null;
      readonly content_checksum: string | null;
      readonly criteria_json: unknown;
      readonly filters_json: unknown;
      readonly grounding_checksum: string | null;
      readonly grounding_json: unknown;
      readonly outcome: string;
      readonly role_brain_version_id: string | null;
      readonly role_id: string | null;
      readonly strategy_id: string | null;
      readonly strategy_root_lock_version: string | null;
      readonly strategy_version_id: string | null;
    }>(
      `select ready.outcome,ready.role_id::text,ready.company_id::text,
         ready.strategy_id::text,ready.strategy_version_id::text,
         ready.strategy_root_lock_version::text,ready.content_checksum,
         ready.grounding_checksum,ready.filters_json,ready.criteria_json,
         ready.grounding_json,ready.role_brain_version_id::text,
         ready.company_brain_version_id::text,ready.approval_id::text
       from private.load_approved_strategy_for_sourcing($1::uuid) ready`,
      [expected.roleId],
    );
    const ready = readiness.rows[0];
    if (
      readiness.rows.length !== 1 ||
      ready?.outcome !== "ready" ||
      ready.role_id !== expected.roleId ||
      ready.company_id !== expected.companyId ||
      ready.strategy_id !== expected.strategy.id ||
      ready.strategy_version_id !== expected.strategy.appliedVersionId ||
      ready.strategy_root_lock_version !== expected.strategy.rootLockVersion ||
      ready.content_checksum !== expected.strategy.appliedContentChecksum ||
      ready.grounding_checksum !== expected.strategy.appliedGroundingChecksum ||
      JSON.stringify(ready.filters_json) !==
        JSON.stringify(expected.strategy.filtersJson) ||
      JSON.stringify(ready.criteria_json) !==
        JSON.stringify(expected.strategy.criteriaJson) ||
      JSON.stringify(ready.grounding_json) !==
        JSON.stringify(expected.strategy.groundingJson) ||
      ready.role_brain_version_id !== expected.roleBrain.versionId ||
      ready.company_brain_version_id !== expected.companyBrain.versionId ||
      ready.approval_id !== expected.strategy.approvalId
    ) {
      fail();
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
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
  let stage = "verify_topology";
  try {
    const topology = await verifyLocalSupabaseTopology(
      preparation.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") fail();

    stage = "connect_admin";
    await admin.connect();
    adminConnected = true;
    stage = "create_recovery_database";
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
      stage = "migrate_recovery_database";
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

    stage = "restore_database_archive";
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
      stage = "verify_recovered_fixtures";
      await verification.connect();
      if (fixtureExpectation?.modernStrategy !== undefined) {
        await verifyModernStrategyRecoveryReplays(
          verification,
          fixtureExpectation.modernStrategy,
        );
      }
      if (fixtureExpectation?.enrichment !== undefined)
        await verifyEnrichmentRecoveryFixture(
          verification,
          fixtureExpectation.enrichment,
        );
      if (fixtureExpectation?.sourcingSearch !== undefined)
        await verifySourcingSearchRecoveryFixture(
          verification,
          fixtureExpectation.sourcingSearch,
        );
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
      if (fixtureExpectation?.modernStrategy !== undefined) {
        await verifyModernStrategyRecoveryFixture(
          verification,
          fixtureExpectation.modernStrategy,
        );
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
    console.error(`Production backup recovery stage failed: ${stage}.`);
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
