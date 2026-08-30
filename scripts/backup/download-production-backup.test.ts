import assert from "node:assert/strict";
import test from "node:test";

import type { ProductionBackupDestinationConfig } from "../../packages/config/src/backup.js";
import type { ProductionBackupManifest } from "./manifest.js";
import { runProductionBackupDownloadCli } from "./download-production-backup.js";

const backupId = "2026-08-28/1234-1";
const config: ProductionBackupDestinationConfig = {
  bucket: "provena-production-backups-123456789012-us-east-1",
  kmsKeyArn:
    "arn:aws:kms:us-east-1:123456789012:key/12345678-1234-1234-1234-123456789abc",
  region: "us-east-1",
  roleArn: "arn:aws:iam::123456789012:role/provena-production-backup-restore",
};
const manifest: ProductionBackupManifest = {
  appVersion: "a".repeat(40),
  backupId,
  createdAt: "2026-08-28T12:00:00.000Z",
  database: {
    archivePath: "database/app-data.dump",
    boundAuthUserIdsPath: "database/bound-auth-user-ids.json",
    excludedTables: ["app.schema_revisions"],
    exportedTables: [],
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
  projectRef: "abcdefghijklmnopqrst",
  schema: {
    currentRevision: "20260828115502",
    minimumRuntimeRevision: "20260827114317",
  },
  storageBuckets: [],
};

test("downloads one exact backup into an absolute runner directory", async () => {
  const stdout: string[] = [];
  let calls = 0;
  const exitCode = await runProductionBackupDownloadCli(
    ["--", backupId, "/tmp/provena-retained-bundle"],
    {
      download: async (selected, target, loadedConfig) => {
        calls += 1;
        assert.equal(selected, backupId);
        assert.equal(target, "/tmp/provena-retained-bundle");
        assert.equal(loadedConfig, config);
        return manifest;
      },
      loadConfig: () => config,
      runner: { run: () => ({ status: 1, stdout: "" }) },
      stderr: () => undefined,
      stdout: (message) => stdout.push(message),
    },
  );

  assert.equal(exitCode, 0);
  assert.equal(calls, 1);
  assert.deepEqual(stdout, [
    "Production backup download passed (2 retained files).",
  ]);
});

test("rejects invalid download selectors before loading credentials", async () => {
  let calls = 0;
  const errors: string[] = [];
  const dependencies = {
    download: async () => manifest,
    loadConfig: () => {
      calls += 1;
      return config;
    },
    runner: { run: () => ({ status: 1, stdout: "" }) },
    stderr: (message: string) => errors.push(message),
    stdout: () => undefined,
  };

  for (const arguments_ of [
    [],
    ["latest", "/tmp/bundle"],
    [backupId, "relative"],
    [backupId, "/tmp/bundle", "unexpected"],
  ]) {
    assert.equal(
      await runProductionBackupDownloadCli(arguments_, dependencies),
      2,
    );
  }
  assert.equal(calls, 0);
  assert.equal(errors.length, 4);
});
