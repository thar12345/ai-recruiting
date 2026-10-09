import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
  classifyRecoveryDatabaseFailure,
  classifySupabaseCliResetFailure,
  cleanupHostedProductionBackupRecovery,
  clearHostedRecoveryStorage,
  hostedRecoveryClientConfig,
  hostedPostgresRestoreArguments,
  hostedSupabaseResetArguments,
  restoreHostedProductionBackup,
  restoreHostedRecoveryStorage,
  resetHostedRecoveryOwnedSchemas,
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
  storage: {
    accessKeyId: "recovery-storage-access-key",
    endpoint: `https://${recoveryProjectRef}.storage.supabase.co/storage/v1/s3`,
    region: "us-east-1",
    secretAccessKey: "recovery-storage-secret-key",
  },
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
  storageBuckets: classification.storageBuckets.map((bucket) => ({
    ...bucket,
    objects: [],
  })),
};
const runner: CommandRunner = {
  run: () => ({ status: 0, stdout: "" }),
};

test("classifies recovery database failures without returning secret-bearing detail", () => {
  const secret = "do-not-log-this-password";
  const failures: ReadonlyArray<readonly [unknown, string]> = [
    [{ code: "28P01", message: secret }, "authentication_rejected"],
    [
      new Error(`password authentication failed for ${secret}`),
      "authentication_rejected",
    ],
    [new Error(`lookup ENOTFOUND ${secret}`), "dns_not_found"],
    [
      new Error(`x509: certificate rejected ${secret}`),
      "tls_validation_failed",
    ],
    [new Error(secret), "unclassified"],
    [new Error(`must be owner of schema ${secret}`), "insufficient_privilege"],
  ];
  for (const [failure, expected] of failures) {
    const category = classifyRecoveryDatabaseFailure(failure);
    assert.equal(category, expected);
    assert.equal(category.includes(secret), false);
  }
});

test("classifies Supabase CLI stdout without reflecting a database URL or password", () => {
  const secret = "do-not-log-this-password";
  const output = JSON.stringify({
    _tag: "Error",
    error: {
      code: "LegacyDbResetError",
      message: `failed to reset postgresql://postgres:do-not-log-this-password@example.test/postgres`,
    },
  });
  const category = classifySupabaseCliResetFailure({
    status: 1,
    stderr: "",
    stdout: output,
  });
  assert.equal(
    category,
    "cli_status_1__code_LegacyDbResetError__stdout_yes__stderr_no__markers_none",
  );
  assert.equal(category.includes(secret), false);
  assert.equal(
    classifySupabaseCliResetFailure({
      status: 1,
      stderr: "",
      stdout: JSON.stringify({
        _tag: "Error",
        error: { code: "LegacyDbConnectError", message: "dial ECONNREFUSED" },
      }),
    }),
    "connection_refused",
  );
  assert.equal(
    classifySupabaseCliResetFailure({
      status: 1,
      stderr: "FileSystem: invalid project config",
      stdout: `Resetting database for ${secret}`,
    }),
    "cli_status_1__code_none__stdout_yes__stderr_yes__markers_config_filesystem_invalid_project",
  );
});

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

test("restores and clears exact classified Storage objects with in-memory credentials", () => {
  const root = mkdtempSync(path.join(tmpdir(), "provena-hosted-storage-"));
  const archivePath = "storage/intake-transcripts/00000000.bin";
  mkdirSync(path.join(root, "storage", "intake-transcripts"), {
    recursive: true,
  });
  writeFileSync(path.join(root, archivePath), "abc", { mode: 0o600 });
  const storageManifest: ProductionBackupManifest = {
    ...manifest,
    files: [
      ...manifest.files,
      { bytes: 3, path: archivePath, sha256: "d".repeat(64) },
    ],
    storageBuckets: [
      { disposition: "exported", name: "candidate-imports", objects: [] },
      { disposition: "exported", name: "heyreach-exports", objects: [] },
      {
        disposition: "exported",
        name: "intake-transcripts",
        objects: [
          {
            archivePath,
            bytes: 3,
            etag: '"900150983cd24fb0d6963f7d28e17f72"',
            key: "00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002/transcript.txt",
            sha256: "d".repeat(64),
          },
        ],
      },
    ],
  };
  const objects: Array<{ ETag: string; Key: string; Size: number }> = [];
  const buckets = [
    "candidate-imports",
    "heyreach-exports",
    "intake-transcripts",
  ];
  const calls: string[][] = [];
  const storageRunner: CommandRunner = {
    run: (_command, arguments_, environment) => {
      calls.push([...arguments_]);
      assert.deepEqual(environment, {
        AWS_ACCESS_KEY_ID: config.storage.accessKeyId,
        AWS_SECRET_ACCESS_KEY: config.storage.secretAccessKey,
      });
      const operation = arguments_.join(" ");
      if (operation.includes("s3api list-buckets")) {
        return {
          status: 0,
          stdout: JSON.stringify({
            Buckets: buckets.map((Name) => ({ Name })),
          }),
        };
      }
      if (operation.includes("s3api list-objects-v2")) {
        return {
          status: 0,
          stdout: JSON.stringify({
            Contents: operation.includes("intake-transcripts") ? objects : [],
          }),
        };
      }
      if (operation.includes("s3api put-object")) {
        objects.push({
          ETag: storageManifest.storageBuckets[2]!.objects[0]!.etag,
          Key: storageManifest.storageBuckets[2]!.objects[0]!.key,
          Size: 3,
        });
        return { status: 0, stdout: "{}" };
      }
      if (operation.includes("s3api delete-object")) {
        objects.splice(0);
        return { status: 0, stdout: "{}" };
      }
      if (operation.includes("s3api delete-bucket")) {
        const bucket = arguments_[arguments_.indexOf("--bucket") + 1]!;
        if (bucket === "intake-transcripts") assert.equal(objects.length, 0);
        buckets.splice(buckets.indexOf(bucket), 1);
        return { status: 0, stdout: "{}" };
      }
      return { status: 1, stdout: "" };
    },
  };

  try {
    restoreHostedRecoveryStorage(config, root, storageManifest, storageRunner);
    assert.equal(objects.length, 1);
    clearHostedRecoveryStorage(config, storageRunner);
    assert.equal(objects.length, 0);
    assert.equal(buckets.length, 0);
    assert.equal(
      calls
        .flat()
        .some((argument) => argument.includes(config.storage.secretAccessKey)),
      false,
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("recovery Storage cleanup accepts a classified subset after partial reset", () => {
  const buckets = ["intake-transcripts"];
  const calls: string[] = [];
  clearHostedRecoveryStorage(config, {
    run: (_command, arguments_) => {
      const operation = arguments_[arguments_.indexOf("s3api") + 1]!;
      calls.push(operation);
      if (operation === "list-buckets") {
        return {
          status: 0,
          stdout: JSON.stringify({
            Buckets: buckets.map((Name) => ({ Name })),
          }),
        };
      }
      if (operation === "list-objects-v2") return { status: 0, stdout: "{}" };
      if (operation === "delete-bucket") {
        buckets.splice(0);
        return { status: 0, stdout: "" };
      }
      return { status: 1, stdout: "" };
    },
  });
  assert.deepEqual(calls, [
    "list-buckets",
    "list-objects-v2",
    "list-objects-v2",
    "delete-bucket",
    "list-buckets",
  ]);
});

test("recovery Storage cleanup refuses unknown buckets before any deletion", () => {
  const calls: string[] = [];
  assert.throws(() =>
    clearHostedRecoveryStorage(config, {
      run: (_command, arguments_) => {
        calls.push(arguments_[arguments_.indexOf("s3api") + 1]!);
        return {
          status: 0,
          stdout: JSON.stringify({ Buckets: [{ Name: "unclassified" }] }),
        };
      },
    }),
  );
  assert.deepEqual(calls, ["list-buckets"]);
});

test("recovery Storage cleanup requires bucket deletion success and empty readback", () => {
  for (const status of [1, 0]) {
    assert.throws(() =>
      clearHostedRecoveryStorage(config, {
        run: (_command, arguments_) => {
          if (arguments_[arguments_.indexOf("s3api") + 1] === "list-buckets")
            return {
              status: 0,
              stdout: JSON.stringify({
                Buckets: [{ Name: "intake-transcripts" }],
              }),
            };
          if (arguments_[arguments_.indexOf("s3api") + 1] === "list-objects-v2")
            return { status: 0, stdout: "{}" };
          if (arguments_[arguments_.indexOf("s3api") + 1] === "delete-bucket")
            return { status, stdout: "" };
          return { status: 1, stdout: "" };
        },
      }),
    );
  }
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

test("accepts only a current classified production backup for the isolated target", () => {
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

test("uses pinned standard reset and data-only database restore commands", () => {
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
  assert.equal(reset[reset.indexOf("--output-format") + 1], "json");

  const root = mkdtempSync(path.join(tmpdir(), "provena-hosted-command-"));
  try {
    const restore = hostedPostgresRestoreArguments(root, rootCertificatePath);
    assert.deepEqual(restore.slice(0, 2), ["run", "--rm"]);
    assert.equal(restore[restore.indexOf("--dbname") + 1], "postgres");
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

test("rolls back an owner or isolation refusal before the CLI reset", async () => {
  const calls: string[] = [];
  const refusal = new Error("Hosted recovery schema reset boundary failed");
  await assert.rejects(
    resetHostedRecoveryOwnedSchemas({
      query: async (sql) => {
        calls.push(sql);
        if (sql.startsWith("do ")) throw refusal;
      },
    }),
    (error) => error === refusal,
  );
  assert.equal(calls[0], "begin");
  assert.equal(calls.at(-1), "rollback");
  assert.equal(calls.includes("commit"), false);
});
