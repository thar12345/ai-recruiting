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
  let initialMemberCount = "0";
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
    if (!/^(0|[1-9][0-9]*)$/u.test(initialMemberCount)) fail();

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
    );
    if (
      JSON.stringify(Object.keys(summary.databaseRows)) !==
        JSON.stringify(database.exportedTables) ||
      summary.storageFiles !== 0 ||
      summary.databaseRows["app.members"] !==
        (BigInt(initialMemberCount) + 1n).toString() ||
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
