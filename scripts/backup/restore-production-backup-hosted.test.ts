import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import type { Client } from "pg";

import type { HostedProductionRecoveryConfig } from "../../packages/config/src/backup.js";
import {
  MAX_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
} from "../../packages/database/src/schema-compatibility.js";
import type { MigrationFile } from "../database/migration-contract.js";
import { readProductionBackupClassification } from "./classification.js";
import type { CommandRunner } from "./create-production-backup.js";
import {
  parseProductionBackupManifest,
  type ProductionBackupManifest,
} from "./manifest.js";
import {
  cleanupHostedProductionBackupRecovery,
  hostedRecoveryClientConfig,
  hostedPostgresRestoreArguments,
  hostedSupabaseResetArguments,
  restoreHostedProductionBackup,
  runHostedProductionBackupRecoveryCli,
  verifyHostedRecoveryPreflight,
  verifyRecoveryIdentityIsEmpty,
  type HostedRecoveryDependencies,
} from "./restore-production-backup-hosted.js";

const backupId = "2026-08-28/1234-1";
const productionProjectRef = "abcdefghijklmnopqrst";
const stagingProjectRef = "bcdefghijklmnopqrstu";
const recoveryProjectRef = "cdefghijklmnopqrstuv";
const bundleRoot = "/tmp/provena-hosted-recovery-bundle";
const classification = readProductionBackupClassification();
const exportedTables = classification.databaseTables
  .filter(({ disposition }) => disposition === "exported")
  .map(({ name }) => name);
const excludedTables = classification.databaseTables
  .filter(({ disposition }) => disposition !== "exported")
  .map(({ name }) => name);
const config: HostedProductionRecoveryConfig = {
  directUrl: `postgresql://postgres.${recoveryProjectRef}:secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`,
  productionProjectRef,
  projectRef: recoveryProjectRef,
  region: "us-east-1",
  stagingProjectRef,
};
const inventory: readonly MigrationFile[] = [
  {
    filename: `${MAX_SCHEMA_REVISION}_create_v1_product_schema_baseline.sql`,
    name: "create_v1_product_schema_baseline",
    statements: [],
    version: MAX_SCHEMA_REVISION,
  },
];
const manifest: ProductionBackupManifest = {
  appVersion: "a".repeat(40),
  backupId,
  createdAt: "2026-08-28T12:00:00.000Z",
  database: {
    archivePath: "database/app-data.dump",
    boundAuthUserIdsPath: "database/bound-auth-user-ids.json",
    excludedTables,
    exportedTables,
  },
  files: [
    {
      bytes: 1,
      path: "database/app-data.dump",
      sha256: "b".repeat(64),
    },
    {
      bytes: 24,
      path: "database/bound-auth-user-ids.json",
      sha256: "c".repeat(64),
    },
  ],
  formatVersion: 2,
  projectRef: productionProjectRef,
  schema: {
    currentRevision: MAX_SCHEMA_REVISION,
    minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
  },
  storageBuckets: [],
};
const runner: CommandRunner = {
  run: () => ({ status: 0, stdout: "" }),
};

test("uses the reviewed transport projection for hosted recovery clients", () => {
  const clientConfig = hostedRecoveryClientConfig(
    config.directUrl,
    "provena_hosted_recovery_test",
  );
  assert.equal(
    new URL(String(clientConfig.connectionString)).searchParams.has("sslmode"),
    false,
  );
  assert.equal(
    typeof clientConfig.ssl === "object" && clientConfig.ssl.rejectUnauthorized,
    true,
  );
});

function fakeDependencies(
  calls: string[],
  selectedManifest: ProductionBackupManifest = manifest,
): HostedRecoveryDependencies {
  return {
    readInventory: async () => inventory,
    resetTarget: async () => {
      calls.push("reset");
    },
    restoreData: async () => {
      calls.push("restore");
    },
    verifyBundle: async () => selectedManifest,
    verifyCleanTarget: async () => {
      calls.push("clean");
    },
    verifyRestoredTarget: async () => {
      calls.push("verify");
      return selectedManifest.database.exportedTables.length;
    },
  };
}

test("accepts only a current database-only production backup for the isolated target", () => {
  assert.doesNotThrow(() =>
    verifyHostedRecoveryPreflight(
      backupId,
      recoveryProjectRef,
      config,
      inventory,
      manifest,
    ),
  );

  for (const rejected of [
    { ...manifest, projectRef: stagingProjectRef },
    {
      ...manifest,
      storageBuckets: [
        { disposition: "excluded" as const, name: "documents", objects: [] },
      ],
    },
    {
      ...manifest,
      schema: { ...manifest.schema, currentRevision: "20260828111059" },
    },
  ]) {
    assert.throws(() =>
      verifyHostedRecoveryPreflight(
        backupId,
        recoveryProjectRef,
        config,
        inventory,
        rejected,
      ),
    );
  }
  assert.throws(() =>
    verifyHostedRecoveryPreflight(
      backupId,
      productionProjectRef,
      config,
      inventory,
      manifest,
    ),
  );
});

test("preflight failure cannot call a target mutation", async () => {
  const calls: string[] = [];
  const storageManifest: ProductionBackupManifest = {
    ...manifest,
    storageBuckets: [
      { disposition: "excluded", name: "documents", objects: [] },
    ],
  };
  await assert.rejects(
    restoreHostedProductionBackup(
      backupId,
      bundleRoot,
      recoveryProjectRef,
      config,
      runner,
      fakeDependencies(calls, storageManifest),
    ),
  );
  assert.deepEqual(calls, []);

  const legacyDependencies = fakeDependencies(calls);
  await assert.rejects(
    restoreHostedProductionBackup(
      backupId,
      bundleRoot,
      recoveryProjectRef,
      config,
      runner,
      {
        ...legacyDependencies,
        verifyBundle: async () =>
          parseProductionBackupManifest({ ...manifest, formatVersion: 1 }),
      },
    ),
  );
  assert.deepEqual(calls, []);
});

test("requires an empty Auth and Provena login boundary", async () => {
  let query = "";
  const client = {
    query: async (statement: string) => {
      query = statement;
      return {
        rows: [
          {
            auth_identity_count: "0",
            auth_user_count: "0",
            provena_login_count: "0",
          },
        ],
      };
    },
  } as unknown as Client;
  await verifyRecoveryIdentityIsEmpty(client);
  assert.match(query, /auth[.]identities/u);
  assert.match(query, /auth[.]users/u);
  assert.match(query, /pg_catalog[.]pg_roles/u);
  assert.match(query, /rolcanlogin/u);
  assert.match(query, /\^provena_/u);

  for (const field of [
    "auth_identity_count",
    "auth_user_count",
    "provena_login_count",
  ] as const) {
    await assert.rejects(
      verifyRecoveryIdentityIsEmpty({
        query: async () => ({
          rows: [
            {
              auth_identity_count: "0",
              auth_user_count: "0",
              provena_login_count: "0",
              [field]: "1",
            },
          ],
        }),
      } as unknown as Client),
    );
  }
});

test("resets, restores, verifies, and proves a clean target", async () => {
  const calls: string[] = [];
  assert.deepEqual(
    await restoreHostedProductionBackup(
      backupId,
      bundleRoot,
      recoveryProjectRef,
      config,
      runner,
      fakeDependencies(calls),
    ),
    {
      backupId,
      exportedTables: exportedTables.length,
      recoveryProjectRef,
    },
  );
  assert.deepEqual(calls, [
    "reset",
    "clean",
    "restore",
    "verify",
    "reset",
    "clean",
  ]);
});

test("cleans the target after a failed restore", async () => {
  const calls: string[] = [];
  const dependencies = fakeDependencies(calls);
  await assert.rejects(
    restoreHostedProductionBackup(
      backupId,
      bundleRoot,
      recoveryProjectRef,
      config,
      runner,
      {
        ...dependencies,
        restoreData: async () => {
          calls.push("restore");
          throw new Error("restore failed");
        },
      },
    ),
  );
  assert.deepEqual(calls, ["reset", "clean", "restore", "reset", "clean"]);
});

test("cleanup requires a typed target ref before resetting", async () => {
  const calls: string[] = [];
  const dependencies = fakeDependencies(calls);
  await assert.rejects(
    cleanupHostedProductionBackupRecovery(
      productionProjectRef,
      config,
      runner,
      dependencies,
    ),
  );
  assert.deepEqual(calls, []);

  await cleanupHostedProductionBackupRecovery(
    recoveryProjectRef,
    config,
    runner,
    dependencies,
  );
  assert.deepEqual(calls, ["reset", "clean"]);
});

test("uses pinned standard reset and database-only restore commands", () => {
  const rootCertificatePath = "/tmp/provena-supabase-root.crt";
  const reset = hostedSupabaseResetArguments(config, rootCertificatePath);
  assert.deepEqual(reset.slice(1, 3), ["db", "reset"]);
  assert.equal(reset.includes(config.directUrl), false);
  const resetUrl = new URL(reset[reset.indexOf("--db-url") + 1] ?? "");
  assert.equal(resetUrl.searchParams.get("sslmode"), "verify-full");
  assert.equal(resetUrl.searchParams.get("sslrootcert"), rootCertificatePath);
  for (const option of ["--db-url", "--no-seed", "--yes", "--workdir"]) {
    assert.equal(reset.includes(option), true);
  }

  const root = mkdtempSync(path.join(tmpdir(), "provena-hosted-command-"));
  try {
    const restore = hostedPostgresRestoreArguments(root, rootCertificatePath);
    assert.deepEqual(restore.slice(0, 2), ["run", "--rm"]);
    assert.match(restore.join("\n"), /postgres:17[.]6-bookworm@sha256:/u);
    assert.equal(restore.includes(`${root}:/backup:ro`), true);
    assert.equal(restore.includes("PGSSLMODE=verify-full"), true);
    assert.equal(
      restore.includes("PGSSLROOTCERT=/tmp/provena-supabase-root-2021.crt"),
      true,
    );
    assert.equal(
      restore.includes(
        `${rootCertificatePath}:/tmp/provena-supabase-root-2021.crt:ro`,
      ),
      true,
    );
    for (const option of [
      "--exit-on-error",
      "--single-transaction",
      "--data-only",
      "--schema",
      "--role",
      "provena_migrator",
      "--no-owner",
      "--no-privileges",
    ]) {
      assert.equal(restore.includes(option), true);
    }
    for (const forbidden of ["--clean", "--create", "--disable-triggers"]) {
      assert.equal(restore.includes(forbidden), false);
    }
    assert.doesNotMatch(restore.join("\n"), /postgresql:|PGPASSWORD/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("exposes only preflight, restore, and cleanup CLI modes", async () => {
  const calls: string[] = [];
  let configLoads = 0;
  const dependencies = {
    cleanup: async () => {
      calls.push("cleanup");
    },
    loadConfig: () => {
      configLoads += 1;
      return config;
    },
    preflight: async () => {
      calls.push("preflight");
      return { inventory, manifest };
    },
    restore: async () => {
      calls.push("restore");
      return { backupId, exportedTables: 0, recoveryProjectRef };
    },
    runner,
    stderr: () => undefined,
    stdout: () => undefined,
  };

  assert.equal(
    await runHostedProductionBackupRecoveryCli(
      ["preflight", backupId, bundleRoot, recoveryProjectRef],
      dependencies,
    ),
    0,
  );
  assert.equal(
    await runHostedProductionBackupRecoveryCli(
      ["restore", backupId, bundleRoot, recoveryProjectRef],
      dependencies,
    ),
    0,
  );
  assert.equal(
    await runHostedProductionBackupRecoveryCli(
      ["cleanup", recoveryProjectRef],
      dependencies,
    ),
    0,
  );
  assert.deepEqual(calls, ["preflight", "restore", "cleanup"]);
  assert.equal(configLoads, 3);

  assert.equal(
    await runHostedProductionBackupRecoveryCli(
      ["restore", "latest", "relative", recoveryProjectRef],
      dependencies,
    ),
    2,
  );
  assert.equal(configLoads, 3);
});
