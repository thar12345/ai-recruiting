import assert from "node:assert/strict";
import test from "node:test";

import type { BackupDatabaseProvisioningConfig } from "../../packages/config/src/backup.js";

import {
  backupLoginProvisioningSql,
  runBackupDatabaseProvisioningCli,
} from "./provision-database-login.js";

const config = {
  backupUrl: "backup-url",
  directUrl: "owner-url",
  password: "backup-secret",
  projectRef: "abcdefghijklmnopqrst",
} satisfies BackupDatabaseProvisioningConfig;

test("provisions one bounded read-only backup login without embedding its password", () => {
  assert.match(backupLoginProvisioningSql, /provena_backup_login/u);
  assert.match(backupLoginProvisioningSql, /connection limit 1/u);
  assert.match(backupLoginProvisioningSql, /grant provena_backup/u);
  assert.match(
    backupLoginProvisioningSql,
    /admin false, inherit true, set false/u,
  );
  assert.match(backupLoginProvisioningSql, /statement_timeout = '25min'/u);
  assert.match(backupLoginProvisioningSql, /role_row\.rolsuper/u);
  assert.match(backupLoginProvisioningSql, /role_row\.rolbypassrls/u);
  assert.doesNotMatch(backupLoginProvisioningSql, /backup-secret/u);
});

test("runs only for an explicit production target", async () => {
  const calls: BackupDatabaseProvisioningConfig[] = [];
  const output: string[] = [];
  const dependencies = {
    loadConfig: () => config,
    provision: async (value: BackupDatabaseProvisioningConfig) => {
      calls.push(value);
    },
    stderr: (message: string) => output.push(message),
    stdout: (message: string) => output.push(message),
  };

  assert.equal(
    await runBackupDatabaseProvisioningCli(["production"], dependencies),
    0,
  );
  assert.deepEqual(calls, [config]);
  assert.equal(
    await runBackupDatabaseProvisioningCli(["staging"], dependencies),
    2,
  );
  assert.equal(calls.length, 1);
});

test("maps provisioning failures to one fixed error", async () => {
  const output: string[] = [];
  const exitCode = await runBackupDatabaseProvisioningCli(["production"], {
    loadConfig: () => config,
    provision: async () => {
      throw new Error("database-secret");
    },
    stderr: (message) => output.push(message),
    stdout: (message) => output.push(message),
  });

  assert.equal(exitCode, 1);
  assert.deepEqual(output, [
    "Production backup database login provisioning failed.",
  ]);
});
