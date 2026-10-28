import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { QueryResultRow } from "pg";

import { readCheckedMigrationInventory } from "../database/checked-migration-inventory.js";
import type { MigrationFile } from "../database/migration-contract.js";
import { migrationBodyStatements } from "../database/migration-transaction.js";
import {
  outreachIndexMigrationBody,
  outreachIndexMigrationVersion,
} from "../database/outreach-maintenance-index.js";
import {
  MAX_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
} from "../../packages/database/src/schema-compatibility.js";
import {
  readStagingDatabaseInventory,
  stagingFileRecord,
  type StagingMaintenanceManifest,
} from "./staging-maintenance-inventory.js";
import {
  stagingMaintenanceSourceFromLedger,
  maintenanceEnvironmentMatches,
} from "./staging-maintenance-source-profile.js";

export const stagingRestoreImage =
  "public.ecr.aws/supabase/postgres@sha256:86a2e078779e5bdccda1f6f6c5063aa9779a322d1fface5fb408d051909b230f";
const database = "staging_restore";
const administrator = "staging_restore_admin";
const label = "provena.staging-maintenance-restore";
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;

export function stagingMigrationReplaySql(
  migration: MigrationFile,
  productionOutreachMaintenance = false,
): string {
  const statements =
    productionOutreachMaintenance &&
    migration.version === outreachIndexMigrationVersion
      ? outreachIndexMigrationBody(migration)
      : migrationBodyStatements(migration);
  return `begin;\n${statements.join(";\n")};\ninsert into supabase_migrations.schema_migrations(version,name,statements) values (${quote(migration.version)},${quote(migration.name)},ARRAY[${migration.statements.map(quote).join(",")}]);\ncommit;`;
}

export function safeStagingArchivePath(value: string): boolean {
  return (
    /^(?:database|platform|storage)\/[a-zA-Z0-9_./-]+$/.test(value) &&
    !value
      .split("/")
      .some((part) => part === ".." || part === "." || part === "")
  );
}

/** Only CREATE ROLE is made repeatable against platform bootstrap roles. All
 * ALTER ROLE / GRANT statements remain authoritative and failures stay fatal. */
export function restoreRoleStatements(sql: string): string {
  assert.ok(
    !/\bPASSWORD\s+(?!NULL\b)/i.test(sql),
    "passwordless role inventory required",
  );
  assert.ok(!sql.includes(administrator), "reserved restore administrator");
  let creates = 0;
  const result = sql.replace(
    /^CREATE ROLE ("(?:[^"\n]|"")+"|[a-zA-Z_][a-zA-Z0-9_$]*);$/gm,
    (_line, identifier: string) => {
      creates++;
      const name = identifier.startsWith('"')
        ? identifier.slice(1, -1).replaceAll('""', '"')
        : identifier;
      // The delimiter cannot be supplied through an identifier in this role dump.
      assert.ok(!identifier.includes("$staging_role$"));
      return `DO $staging_role$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=${quote(name)}) THEN CREATE ROLE ${identifier}; END IF; END $staging_role$;`;
    },
  );
  assert.ok(creates > 0, "role inventory required");
  return result;
}

/** The archive can contain event triggers whose authoritative owner is a
 * hosted NOSUPERUSER role. Create every referenced role before pg_restore,
 * but defer the hosted attributes and memberships until object ownership has
 * been restored. */
export function restoreRoleCreationStatements(sql: string): string {
  restoreRoleStatements(sql); // Validate the entire authoritative role dump.
  const creates = sql.match(
    /^CREATE ROLE ("(?:[^"\n]|"")+"|[a-zA-Z_][a-zA-Z0-9_$]*);$/gm,
  );
  assert.ok(creates !== null && creates.length > 0, "role inventory required");
  return restoreRoleStatements(creates.join("\n"));
}

const initializationMarker =
  "PostgreSQL init process complete; ready for start up.";

export function stagingRestoreInitializationComplete(logs: string): boolean {
  return logs.includes(initializationMarker);
}

type StagingRestoreInventoryRole = "provena_migrator" | undefined;

/** The restore verifier invokes psql separately for every inventory query, so
 * carry the inventory reader's reviewed role scope into the next SELECT
 * explicitly. The isolated restored database has no concurrent writers; this
 * preserves the authorization boundary that SET LOCAL supplies to the hosted
 * snapshot client without exposing a socket or publishing a port. */
export function stagingRestoreInventoryQueryStatement(
  statement: string,
  role: StagingRestoreInventoryRole,
): { role: StagingRestoreInventoryRole; sql?: string } {
  const normalized = statement.trim();
  if (normalized === "set local role provena_migrator") {
    assert.equal(role, undefined);
    return { role: "provena_migrator" };
  }
  if (normalized === "reset role") {
    assert.equal(role, "provena_migrator");
    return { role: undefined };
  }
  assert.match(normalized, /^select\b/i);
  return {
    role,
    sql: `${role === undefined ? "" : `set role ${role};\n`}set search_path to "$user", public, extensions;\nselect coalesce(json_agg(restored_rows),'[]'::json) from (${statement}) restored_rows;`,
  };
}

/** Verify every referenced byte before Docker receives a read-only mount. */
export async function verifyStagingRestoreBundle(
  root: string,
  expectedProjectRef: string,
): Promise<StagingMaintenanceManifest> {
  assert.ok(path.isAbsolute(root) && /^[a-z]{20}$/.test(expectedProjectRef));
  const rootStat = await lstat(root);
  assert.ok(
    rootStat.isDirectory() &&
      !rootStat.isSymbolicLink() &&
      (rootStat.mode & 0o077) === 0,
  );
  const manifestStat = await lstat(path.join(root, "manifest.json"));
  assert.ok(
    manifestStat.isFile() &&
      !manifestStat.isSymbolicLink() &&
      manifestStat.size < 16 * 1024 * 1024,
  );
  const manifest = JSON.parse(
    await readFile(path.join(root, "manifest.json"), "utf8"),
  ) as StagingMaintenanceManifest;
  assert.equal(manifest.formatVersion, 1);
  assert.ok(
    manifest.environment === "staging" ||
      (manifest.environment === "production" &&
        manifest.projectRef === "rnhlaavrhzcjalzhsomi" &&
        maintenanceEnvironmentMatches(
          "production",
          "refs/heads/production-release",
          stagingMaintenanceSourceFromLedger(
            manifest.database.currentRevision,
            manifest.database.minimumRuntimeRevision,
          ),
          manifest.projectRef,
        )),
  );
  assert.equal(manifest.projectRef, expectedProjectRef);
  assert.match(manifest.gitSha, /^[0-9a-f]{40}$/);
  stagingMaintenanceSourceFromLedger(
    manifest.database.currentRevision,
    manifest.database.minimumRuntimeRevision,
  );
  assert.ok(Array.isArray(manifest.files) && manifest.files.length >= 4);
  assert.ok(Array.isArray(manifest.storageObjects));
  const seen = new Set<string>();
  for (const file of manifest.files) {
    assert.ok(safeStagingArchivePath(file.path) && !seen.has(file.path));
    seen.add(file.path);
    assert.ok(Number.isSafeInteger(file.bytes) && file.bytes >= 0);
    assert.match(file.sha256, /^[a-f0-9]{64}$/);
    const pieces = file.path.split("/");
    for (let i = 1; i <= pieces.length; i++) {
      const info = await lstat(path.join(root, ...pieces.slice(0, i)));
      assert.ok(!info.isSymbolicLink());
      assert.ok(i === pieces.length ? info.isFile() : info.isDirectory());
    }
    assert.deepEqual(
      await stagingFileRecord(path.join(root, file.path), file.path),
      file,
    );
  }
  for (const required of [
    "database/full.dump",
    "database/roles.sql",
    "database/inventory.json",
    "platform/auth-config.json",
    "platform/storage-buckets.json",
  ])
    assert.ok(seen.has(required));
  assert.deepEqual(
    JSON.parse(
      await readFile(path.join(root, "database/inventory.json"), "utf8"),
    ),
    manifest.database,
  );
  const objectPaths = new Set<string>();
  const objectNames = new Set<string>();
  for (const object of manifest.storageObjects) {
    assert.ok(
      typeof object.bucket === "string" &&
        object.bucket.length > 0 &&
        typeof object.name === "string" &&
        object.name.length > 0,
    );
    assert.match(object.path, /^storage\/objects\/[0-9]+\.bin$/);
    const identity = JSON.stringify([object.bucket, object.name]);
    assert.ok(!objectPaths.has(object.path) && !objectNames.has(identity));
    objectPaths.add(object.path);
    objectNames.add(identity);
    assert.ok(
      manifest.files.some(
        (file) =>
          file.path === object.path &&
          file.bytes === object.bytes &&
          file.sha256 === object.sha256,
      ),
    );
  }
  return manifest;
}

export function verifyRestoredStorageObjects(
  manifest: StagingMaintenanceManifest,
  rows: readonly Readonly<{
    bucket: string;
    name: string;
    bytes: string | null;
  }>[],
): void {
  const key = (row: { bucket: string; name: string }) =>
    JSON.stringify([row.bucket, row.name]);
  const ordered = <T extends { bucket: string; name: string }>(
    values: readonly T[],
  ) =>
    [...values].sort((a, b) =>
      key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0,
    );
  assert.deepEqual(
    ordered(rows),
    ordered(
      manifest.storageObjects.map(({ bucket, name, bytes }) => ({
        bucket,
        name,
        bytes: String(bytes),
      })),
    ),
  );
}

function docker(args: readonly string[], input?: string): string {
  const result = spawnSync("docker", [...args], {
    input,
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
    shell: false,
  });
  // PostgreSQL errors can include private row contents. Never expose stderr.
  if (
    result.error !== undefined ||
    result.status !== 0 ||
    result.signal !== null
  )
    throw new Error("staging_restore_command_failed");
  return result.stdout;
}

export function stagingRestoreContainerArguments(
  root: string,
  name: string,
  marker: string,
): readonly string[] {
  assert.ok(
    path.isAbsolute(root) &&
      !root.includes(",") &&
      /^provena-staging-restore-[0-9a-f]{32}$/.test(name) &&
      /^[0-9a-f-]{36}$/.test(marker),
  );
  return [
    "run",
    "--detach",
    "--network",
    "none",
    "--name",
    name,
    "--label",
    `${label}=${marker}`,
    "--mount",
    `type=bind,source=${root},target=/recovery,readonly`,
    "--env",
    "POSTGRES_PASSWORD=synthetic-network-isolated-restore",
    stagingRestoreImage,
    "postgres",
    "-c",
    "cron.launch_active_jobs=off",
  ];
}

/** Restores only into a newly created, labelled, network-isolated container.
 * There is no URL/host option and no access to the operator's fixed-port stack. */
export async function verifyStagingMaintenanceRestore(
  root: string,
  expectedProjectRef: string,
) {
  const manifest = await verifyStagingRestoreBundle(root, expectedProjectRef);
  const sourceHead = manifest.database.currentRevision;
  const inventory = await readCheckedMigrationInventory();
  const sourceVersions = inventory
    .filter((item) => item.version <= sourceHead)
    .map((item) => item.version);
  assert.deepEqual(manifest.database.migrationVersions, sourceVersions);
  assert.equal(inventory.at(-1)?.version, MAX_SCHEMA_REVISION);
  const name = `provena-staging-restore-${randomUUID().replaceAll("-", "")}`;
  const marker = randomUUID();
  let created = false;
  let administratorReady = false;
  let inventoryRole: StagingRestoreInventoryRole;
  let stage = "create";
  const sql = (statement: string, target = database, user = "supabase_admin") =>
    docker(
      [
        "exec",
        "-i",
        name,
        "psql",
        "-X",
        "-q",
        "-A",
        "-t",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        user,
        "-d",
        target,
      ],
      administratorReady
        ? `set role ${administrator};\n${statement}`
        : statement,
    );
  const query = async <T extends QueryResultRow>(
    statement: string,
  ): Promise<{ rows: T[] }> => {
    const command = stagingRestoreInventoryQueryStatement(
      statement,
      inventoryRole,
    );
    inventoryRole = command.role;
    if (command.sql === undefined) return { rows: [] };
    return {
      rows: JSON.parse(sql(command.sql)) as T[],
    };
  };
  try {
    docker(stagingRestoreContainerArguments(root, name, marker));
    created = true;
    stage = "ready";
    const deadline = Date.now() + 60_000;
    for (;;) {
      try {
        // The entrypoint starts a temporary server while installing platform
        // schemas, then stops it. Wait until it execs the final postgres server.
        // The image exposes its temporary initialization server to local psql.
        // Do not mistake that server for the final one: wait for the entrypoint
        // completion marker before issuing any restore command.
        assert.ok(stagingRestoreInitializationComplete(docker(["logs", name])));
        sql("select 1;", "postgres", "supabase_admin");
        break;
      } catch {
        if (Date.now() >= deadline)
          throw new Error("staging_restore_startup_failed");
      }
      await delay(500);
    }
    stage = "roles";
    sql(
      `create role ${administrator} nologin superuser; grant ${administrator} to supabase_admin with set true, inherit false;`,
      "postgres",
      "supabase_admin",
    );
    administratorReady = true;
    sql(
      restoreRoleCreationStatements(
        await readFile(path.join(root, "database/roles.sql"), "utf8"),
      ),
      "postgres",
    );
    // Supabase's hosted postgres role is intentionally NOSUPERUSER, but the
    // source archive contains a platform event trigger owned by that role.
    // PostgreSQL only permits a superuser event-trigger owner. Temporarily
    // elevate the isolated role, then reapply every captured attribute below.
    sql("alter role postgres superuser;", "postgres");
    sql(`create database ${database} template template0;`, "postgres");
    stage = "restore";
    docker([
      "exec",
      name,
      "pg_restore",
      "-U",
      "supabase_admin",
      "--role",
      administrator,
      "-d",
      database,
      "--exit-on-error",
      "--single-transaction",
      "/recovery/database/full.dump",
    ]);
    stage = "roles_finalize";
    sql(
      restoreRoleStatements(
        await readFile(path.join(root, "database/roles.sql"), "utf8"),
      ),
      "postgres",
    );
    stage = "source_database_inventory_read";
    const restoredInventory = await readStagingDatabaseInventory({ query });
    assert.equal(inventoryRole, undefined);
    stage = "source_database_inventory_compare";
    assert.deepEqual(restoredInventory, manifest.database);
    stage = "source_storage_objects";
    verifyRestoredStorageObjects(
      manifest,
      (
        await query<{ bucket: string; name: string; bytes: string | null }>(
          "select bucket_id as bucket,name,metadata->>'size' as bytes from storage.objects",
        )
      ).rows,
    );
    stage = "source_storage_buckets";
    const buckets = JSON.parse(
      await readFile(path.join(root, "platform/storage-buckets.json"), "utf8"),
    ) as { id: string }[];
    assert.ok(
      Array.isArray(buckets) &&
        buckets.every((bucket) => typeof bucket.id === "string"),
    );
    assert.deepEqual(
      buckets.map((bucket) => bucket.id).sort(),
      (await query<{ id: string }>("select id from storage.buckets")).rows
        .map((bucket) => bucket.id)
        .sort(),
    );
    stage = "migrations";
    for (const migration of inventory.filter(
      (item) => item.version > sourceHead,
    )) {
      stage = `migration_${migration.version}`;
      sql(
        stagingMigrationReplaySql(
          migration,
          manifest.environment === "production",
        ),
      );
    }
    stage = "target_inventory";
    const after = await readStagingDatabaseInventory({ query });
    assert.equal(inventoryRole, undefined);
    assert.equal(after.currentRevision, MAX_SCHEMA_REVISION);
    assert.equal(after.minimumRuntimeRevision, MINIMUM_RUNTIME_SCHEMA_REVISION);
    assert.deepEqual(
      after.migrationVersions,
      inventory.map((item) => item.version),
    );
    // Auth and object metadata must survive the application migration chain.
    for (const schema of ["auth", "storage"]) {
      assert.deepEqual(
        after.tables.filter((row) => row.schema === schema),
        manifest.database.tables.filter((row) => row.schema === schema),
      );
    }
    return {
      projectRef: manifest.projectRef,
      backupId: manifest.backupId,
      sourceRevision: sourceHead,
      targetRevision: after.currentRevision,
      authPreserved: true,
      storageObjectsVerified: manifest.storageObjects.length,
      migrated: inventory.length - sourceVersions.length,
    };
  } catch {
    throw new Error(`staging_restore_failed:${stage}`);
  } finally {
    if (created) {
      const identity = docker([
        "inspect",
        "--format",
        `{{ index .Config.Labels "${label}" }}`,
        name,
      ]).trim();
      assert.equal(identity, marker, "restore container identity changed");
      docker(["rm", "--force", "--volumes", name]);
    }
  }
}
