import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { Client } from "pg";

import {
  MAX_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
} from "../../packages/database/src/schema-compatibility.js";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { localSupabaseIdentity } from "../database/supabase-identity.js";
import {
  readDatabaseTableInventory,
  readProductionBackupClassification,
  verifyDatabaseBackupClassification,
} from "./classification.js";
import {
  postgresDumpImage,
  systemCommandRunner,
} from "./create-production-backup.js";
import {
  createBackupFileRecord,
  verifyProductionBackupBundle,
  writeBoundAuthUserIds,
  writeProductionBackupManifest,
} from "./manifest.js";
import { provisionBackupDatabaseLogin } from "./provision-database-login.js";
import { restoreProductionBackupLocally } from "./verify-production-backup-recovery.js";

const smokeFailure = "Local production backup recovery smoke test failed.";
const strategySubmissionPolicyId = "a4000000-0000-4000-8000-000000000001";

function fail(): never {
  throw new Error(smokeFailure);
}

function checkedDocker(arguments_: readonly string[]): void {
  if (systemCommandRunner().run("docker", arguments_).status !== 0) fail();
}

function localAdminUrl(): string {
  const connection = new URL(resolveLocalDatabaseConnectionUrl());
  connection.username = "supabase_admin";
  return connection.toString();
}

function localBackupLoginUrl(password: string): string {
  const connection = new URL(resolveLocalDatabaseConnectionUrl());
  connection.username = "provena_backup_login";
  connection.password = password;
  return connection.toString();
}

async function backupLoginExists(client: Client): Promise<boolean> {
  const result = await client.query<{ readonly role_count: number }>(
    `select pg_catalog.count(*)::integer as role_count
     from pg_catalog.pg_roles
     where rolname = 'provena_backup_login'`,
  );
  const roleCount = result.rows[0]?.role_count;
  if (result.rows.length !== 1 || (roleCount !== 0 && roleCount !== 1)) {
    fail();
  }
  return roleCount === 1;
}

async function recoveryDatabaseCount(client: Client): Promise<number> {
  const result = await client.query<{ readonly database_count: number }>(
    `select pg_catalog.count(*)::integer as database_count
     from pg_catalog.pg_database
     where datname like 'provena\_recovery\_%' escape '\\'`,
  );
  const count = result.rows[0]?.database_count;
  if (result.rows.length !== 1 || !Number.isSafeInteger(count)) fail();
  return count as number;
}

async function runSmoke(): Promise<void> {
  const root = mkdtempSync(path.join(tmpdir(), "provena-recovery-smoke-"));
  const databaseDirectory = path.join(root, "database");
  mkdirSync(databaseDirectory, { mode: 0o700 });
  const runner = systemCommandRunner();
  const source = new Client({
    application_name: "provena_backup_recovery_smoke_source",
    connectionString: localAdminUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  let sourceConnected = false;
  let snapshotLoginOwned = false;
  const syntheticAuthUserId = randomUUID();
  const syntheticMemberId = randomUUID();
  const syntheticCompanyId = randomUUID();
  const syntheticRoleId = randomUUID();
  const syntheticRoleBrainId = randomUUID();
  const syntheticRoleBrainVersionId = randomUUID();
  const syntheticStrategyId = randomUUID();
  const syntheticStrategyVersionId = randomUUID();
  const syntheticStrategyApprovalId = randomUUID();
  const syntheticBucketId = randomUUID();
  let initialMemberCount = "0";
  let initialCompanyCount = "0";
  let initialRoleCount = "0";
  let initialRoleBrainCount = "0";
  let initialRoleBrainVersionCount = "0";
  let initialStrategyCount = "0";
  let initialStrategyVersionCount = "0";
  let initialStrategyApprovalCount = "0";
  let initialStrategyBucketCount = "0";
  try {
    await source.connect();
    sourceConnected = true;
    if (await backupLoginExists(source)) fail();
    snapshotLoginOwned = true;
    const snapshotLoginPassword = `local-${randomUUID()}`;
    await provisionBackupDatabaseLogin({
      backupUrl: localBackupLoginUrl(snapshotLoginPassword),
      directUrl: resolveLocalDatabaseConnectionUrl(),
      password: snapshotLoginPassword,
      projectRef: "local-snapshot-proof",
    });
    await source.query("drop role provena_backup_login");
    snapshotLoginOwned = false;

    const initialRecoveryDatabases = await recoveryDatabaseCount(source);
    const classification = readProductionBackupClassification();
    const database = verifyDatabaseBackupClassification(
      classification,
      await readDatabaseTableInventory(source),
    );
    const startingMembers = await source.query<{
      readonly row_count: string;
    }>("select pg_catalog.count(*)::text as row_count from app.members");
    initialMemberCount = startingMembers.rows[0]?.row_count ?? "invalid";
    const startingCompanies = await source.query<{
      readonly row_count: string;
    }>("select pg_catalog.count(*)::text as row_count from app.companies");
    initialCompanyCount = startingCompanies.rows[0]?.row_count ?? "invalid";
    const startingRoles = await source.query<{
      readonly row_count: string;
    }>("select pg_catalog.count(*)::text as row_count from app.roles");
    initialRoleCount = startingRoles.rows[0]?.row_count ?? "invalid";
    const startingStrategies = await source.query<{
      readonly row_count: string;
    }>("select pg_catalog.count(*)::text as row_count from app.strategies");
    initialStrategyCount = startingStrategies.rows[0]?.row_count ?? "invalid";
    const startingRoleBrains = await source.query<{
      readonly row_count: string;
    }>("select pg_catalog.count(*)::text as row_count from app.role_brains");
    initialRoleBrainCount = startingRoleBrains.rows[0]?.row_count ?? "invalid";
    const startingRoleBrainVersions = await source.query<{
      readonly row_count: string;
    }>(
      "select pg_catalog.count(*)::text as row_count from app.role_brain_versions",
    );
    initialRoleBrainVersionCount =
      startingRoleBrainVersions.rows[0]?.row_count ?? "invalid";
    const startingStrategyVersions = await source.query<{
      readonly row_count: string;
    }>(
      "select pg_catalog.count(*)::text as row_count from app.strategy_versions",
    );
    initialStrategyVersionCount =
      startingStrategyVersions.rows[0]?.row_count ?? "invalid";
    const startingStrategyApprovals = await source.query<{
      readonly row_count: string;
    }>(
      "select pg_catalog.count(*)::text as row_count from app.strategy_approvals",
    );
    initialStrategyApprovalCount =
      startingStrategyApprovals.rows[0]?.row_count ?? "invalid";
    const startingStrategyBuckets = await source.query<{
      readonly row_count: string;
    }>(
      "select pg_catalog.count(*)::text as row_count from app.strategy_ai_submission_buckets",
    );
    initialStrategyBucketCount =
      startingStrategyBuckets.rows[0]?.row_count ?? "invalid";
    if (
      ![
        initialMemberCount,
        initialCompanyCount,
        initialRoleCount,
        initialRoleBrainCount,
        initialRoleBrainVersionCount,
        initialStrategyCount,
        initialStrategyVersionCount,
        initialStrategyApprovalCount,
        initialStrategyBucketCount,
      ].every((count) => /^(0|[1-9][0-9]*)$/u.test(count))
    ) {
      fail();
    }

    await source.query("begin");
    try {
      await source.query("insert into auth.users (id) values ($1::uuid)", [
        syntheticAuthUserId,
      ]);
      await source.query(
        `insert into app.members (id, auth_user_id, email)
         values ($1::uuid, $2::uuid, $3::extensions.citext)`,
        [
          syntheticMemberId,
          syntheticAuthUserId,
          `recovery-smoke-${syntheticMemberId}@example.invalid`,
        ],
      );
      await source.query(
        `insert into app.companies (
           id, name, slug, status, time_zone, created_by_member_id
         ) values (
           $1::uuid, 'Recovery smoke Company', $2::text,
           'active', 'UTC', $3::uuid
         )`,
        [
          syntheticCompanyId,
          `recovery-smoke-${syntheticCompanyId}`,
          syntheticMemberId,
        ],
      );
      await source.query(
        `insert into app.roles (
           id, company_id, title, status, weekly_approval_target,
           created_by_member_id
         ) values (
           $1::uuid, $2::uuid, 'Recovery smoke Role', 'draft', 3, $3::uuid
         )`,
        [syntheticRoleId, syntheticCompanyId, syntheticMemberId],
      );
      await source.query(
        `insert into app.role_brains (id, role_id)
         values ($1::uuid, $2::uuid)`,
        [syntheticRoleBrainId, syntheticRoleId],
      );
      await source.query(
        `insert into app.role_brain_versions (
           id, role_brain_id, version_number, source, schema_version,
           content_checksum, section_coverage_json, created_by_member_id
         ) values (
           $1::uuid, $2::uuid, 1, 'human_edit', 1,
           pg_catalog.repeat('a', 64), '{}'::jsonb, $3::uuid
         )`,
        [syntheticRoleBrainVersionId, syntheticRoleBrainId, syntheticMemberId],
      );
      await source.query(
        `insert into app.strategies (
           id, role_id, company_id, current_version_id,
           latest_approved_version_id
         ) values (
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, $4::uuid
         )`,
        [
          syntheticStrategyId,
          syntheticRoleId,
          syntheticCompanyId,
          syntheticStrategyVersionId,
        ],
      );
      await source.query(
        `insert into app.strategy_versions (
           id, strategy_id, version_number, source, role_brain_version_id,
           filters_json, filters_display_text, criteria_display_text,
           generation_prompt, schema_version
         ) values (
           $1::uuid, $2::uuid, 1, 'prompt_generated', $3::uuid,
           '{}'::jsonb, 'Legacy filters', 'Legacy criteria',
           'Legacy recovery fixture prompt', 1
         )`,
        [
          syntheticStrategyVersionId,
          syntheticStrategyId,
          syntheticRoleBrainVersionId,
        ],
      );
      await source.query(
        `insert into app.strategy_approvals (
           id, strategy_version_id, approval_schema_version,
           approved_by_member_id, approved_at
         ) values (
           $1::uuid, $2::uuid, 1, $3::uuid,
           pg_catalog.transaction_timestamp()
         )`,
        [
          syntheticStrategyApprovalId,
          syntheticStrategyVersionId,
          syntheticMemberId,
        ],
      );
      await source.query(
        `insert into app.strategy_ai_submission_buckets (
           id, capability, member_id, role_id, company_id, bucket_date,
           submission_policy_id, submission_count
         ) values (
           $1::uuid, 'strategy_generation', $2::uuid, $3::uuid, $4::uuid,
           '2026-09-03'::date, $5::uuid, 3
         )`,
        [
          syntheticBucketId,
          syntheticMemberId,
          syntheticRoleId,
          syntheticCompanyId,
          strategySubmissionPolicyId,
        ],
      );
      await source.query("commit");
    } catch (error) {
      await source.query("rollback").catch(() => undefined);
      throw error;
    }

    const owner = statSync(root);
    const environmentPath = path.join(root, "pg-dump.env");
    writeFileSync(
      environmentPath,
      "PGAPPNAME=provena_backup_recovery_smoke_dump\nPGCONNECT_TIMEOUT=10\nPGPASSWORD=postgres\nPGSSLMODE=disable\n",
      { encoding: "utf8", flag: "wx", mode: 0o600 },
    );
    try {
      checkedDocker(["pull", postgresDumpImage]);
      checkedDocker([
        "run",
        "--rm",
        "--user",
        `${owner.uid}:${owner.gid}`,
        "--network",
        localSupabaseIdentity.networkId,
        "--env-file",
        environmentPath,
        "--volume",
        `${root}:/backup`,
        postgresDumpImage,
        "pg_dump",
        "--host",
        `supabase_db_${localSupabaseIdentity.projectId}`,
        "--port",
        "5432",
        "--username",
        "supabase_admin",
        "--role",
        "provena_backup",
        "--dbname",
        "postgres",
        "--format",
        "custom",
        "--data-only",
        "--schema",
        "app",
        "--enable-row-security",
        "--no-owner",
        "--no-privileges",
        ...database.excludedTables.flatMap((table) => [
          "--exclude-table",
          table,
        ]),
        "--file",
        "/backup/database/app-data.dump",
      ]);
    } finally {
      unlinkSync(environmentPath);
    }

    const archive = await createBackupFileRecord(
      root,
      "database/app-data.dump",
    );
    const boundUsers = await source.query<{
      readonly auth_user_id: string;
    }>(
      `select member.auth_user_id::text as auth_user_id
       from app.members as member
       where member.auth_user_id is not null
       order by member.auth_user_id`,
    );
    await writeBoundAuthUserIds(
      root,
      boundUsers.rows.map(({ auth_user_id }) => auth_user_id),
    );
    const boundAuthUsers = await createBackupFileRecord(
      root,
      "database/bound-auth-user-ids.json",
    );
    await writeProductionBackupManifest(root, {
      appVersion: "0".repeat(40),
      backupId: "2026-08-28/1-1",
      createdAt: "2026-08-28T00:00:00.000Z",
      database: {
        archivePath: "database/app-data.dump",
        boundAuthUserIdsPath: "database/bound-auth-user-ids.json",
        excludedTables: database.excludedTables,
        exportedTables: database.exportedTables,
      },
      files: [archive, boundAuthUsers].sort((left, right) =>
        left.path.localeCompare(right.path, "en"),
      ),
      formatVersion: 2,
      projectRef: "abcdefghijklmnopqrst",
      schema: {
        currentRevision: MAX_SCHEMA_REVISION,
        minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
      },
      storageBuckets: classification.storageBuckets.map((bucket) => ({
        disposition: bucket.disposition,
        name: bucket.name,
        objects: [],
      })),
    });
    const manifest = await verifyProductionBackupBundle(root);
    const summary = await restoreProductionBackupLocally(
      root,
      manifest,
      runner,
      {
        legacyStrategyApproval: {
          approvedByMemberId: syntheticMemberId,
          id: syntheticStrategyApprovalId,
          strategyId: syntheticStrategyId,
          strategyVersionId: syntheticStrategyVersionId,
        },
        strategySubmissionBucket: {
          id: syntheticBucketId,
          submissionCount: 3,
          submissionPolicyId: strategySubmissionPolicyId,
        },
      },
    );
    if (
      JSON.stringify(Object.keys(summary.databaseRows)) !==
        JSON.stringify(database.exportedTables) ||
      summary.storageFiles !== 0 ||
      summary.databaseRows["app.members"] !==
        (BigInt(initialMemberCount) + 1n).toString() ||
      summary.databaseRows["app.companies"] !==
        (BigInt(initialCompanyCount) + 1n).toString() ||
      summary.databaseRows["app.roles"] !==
        (BigInt(initialRoleCount) + 1n).toString() ||
      summary.databaseRows["app.role_brains"] !==
        (BigInt(initialRoleBrainCount) + 1n).toString() ||
      summary.databaseRows["app.role_brain_versions"] !==
        (BigInt(initialRoleBrainVersionCount) + 1n).toString() ||
      summary.databaseRows["app.strategies"] !==
        (BigInt(initialStrategyCount) + 1n).toString() ||
      summary.databaseRows["app.strategy_versions"] !==
        (BigInt(initialStrategyVersionCount) + 1n).toString() ||
      summary.databaseRows["app.strategy_approvals"] !==
        (BigInt(initialStrategyApprovalCount) + 1n).toString() ||
      summary.databaseRows["app.strategy_ai_submission_buckets"] !==
        (BigInt(initialStrategyBucketCount) + 1n).toString() ||
      (await recoveryDatabaseCount(source)) !== initialRecoveryDatabases
    ) {
      fail();
    }

    writeFileSync(path.join(root, "database", "app-data.dump"), "invalid");
    let failedRestore = false;
    try {
      await restoreProductionBackupLocally(root, manifest, runner);
    } catch {
      failedRestore = true;
    }
    if (
      !failedRestore ||
      (await recoveryDatabaseCount(source)) !== initialRecoveryDatabases
    ) {
      fail();
    }
  } finally {
    try {
      if (sourceConnected) {
        try {
          await source.query("begin");
          try {
            await source.query(
              "set local session_replication_role = 'replica'",
            );
            await source.query(
              "delete from app.strategy_ai_submission_buckets where id = $1::uuid",
              [syntheticBucketId],
            );
            await source.query(
              "delete from app.strategy_approvals where id = $1::uuid",
              [syntheticStrategyApprovalId],
            );
            await source.query(
              "delete from app.strategy_versions where id = $1::uuid",
              [syntheticStrategyVersionId],
            );
            await source.query(
              "delete from app.strategies where id = $1::uuid",
              [syntheticStrategyId],
            );
            await source.query(
              "delete from app.role_brain_versions where id = $1::uuid",
              [syntheticRoleBrainVersionId],
            );
            await source.query(
              "delete from app.role_brains where id = $1::uuid",
              [syntheticRoleBrainId],
            );
            await source.query("set local session_replication_role = 'origin'");
            await source.query("delete from app.roles where id = $1::uuid", [
              syntheticRoleId,
            ]);
            await source.query(
              "delete from app.companies where id = $1::uuid",
              [syntheticCompanyId],
            );
            await source.query("delete from app.members where id = $1::uuid", [
              syntheticMemberId,
            ]);
            await source.query("delete from auth.users where id = $1::uuid", [
              syntheticAuthUserId,
            ]);
            await source.query("commit");
          } catch (error) {
            await source.query("rollback").catch(() => undefined);
            throw error;
          }
        } finally {
          try {
            if (snapshotLoginOwned) {
              await source.query("drop role if exists provena_backup_login");
            }
          } finally {
            await source.end();
          }
        }
      }
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  }
}

void runSmoke().then(() => {
  console.log("Local production backup recovery smoke test passed.");
});
