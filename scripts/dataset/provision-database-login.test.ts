import assert from "node:assert/strict";
import test from "node:test";

import {
  parseDatasetDatabaseProvisioningEnv,
  productionTrainingDatasetProjectRef,
  type DatasetDatabaseProvisioningConfig,
} from "../../packages/config/src/internal/dataset-env.js";
import {
  MAX_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
} from "../../packages/database/src/schema-compatibility.js";
import { maintenanceEnvironmentMatches } from "../backup/staging-maintenance-source-profile.js";

import {
  datasetLoginHealthIsExpected,
  datasetLoginHealthSql,
  datasetLoginPeopleProbeSql,
  datasetLoginProvisioningSql,
  datasetLoginRevocationSql,
  runDatasetDatabaseProvisioningCli,
  type DatasetLoginHealthRow,
} from "./provision-database-login.js";

const failureLine = "Production dataset reader login provisioning failed.";
const config = {
  datasetUrl: "dataset-url",
  directUrl: "owner-url",
  password: "dataset-secret",
  projectRef: productionTrainingDatasetProjectRef,
} satisfies DatasetDatabaseProvisioningConfig;

function recordingDependencies(
  overrides: Partial<{
    loadConfig: () => DatasetDatabaseProvisioningConfig;
    provision: (value: DatasetDatabaseProvisioningConfig) => Promise<void>;
    revoke: (value: DatasetDatabaseProvisioningConfig) => Promise<void>;
  }> = {},
) {
  const calls: string[] = [];
  const output: string[] = [];
  return {
    calls,
    output,
    dependencies: {
      loadConfig: overrides.loadConfig ?? (() => config),
      provision:
        overrides.provision ??
        (async (value: DatasetDatabaseProvisioningConfig) => {
          assert.equal(value, config);
          calls.push("provision");
        }),
      revoke:
        overrides.revoke ??
        (async (value: DatasetDatabaseProvisioningConfig) => {
          assert.equal(value, config);
          calls.push("revoke");
        }),
      stderr: (message: string) => output.push(message),
      stdout: (message: string) => output.push(message),
    },
  };
}

const healthyRow: DatasetLoginHealthRow = {
  consent_helper_execute: true,
  current_revision: MAX_SCHEMA_REVISION,
  dataset_reader_membership: true,
  direct_membership_count: 1,
  idle_transaction_timeout_ms: 1_800_000,
  lock_timeout_ms: 5_000,
  minimum_runtime_revision: MINIMUM_RUNTIME_SCHEMA_REVISION,
  private_schema_usage: true,
  release_door_execute: true,
  role_bypass_rls: false,
  role_can_login: true,
  role_connection_limit: 1,
  role_create_database: false,
  role_create_role: false,
  role_inherit: true,
  role_replication: false,
  role_superuser: false,
  role_valid_until_bounded: true,
  runtime_schema_state_execute: false,
  schema_metadata_select: false,
  statement_timeout_ms: 1_500_000,
};

test("pins the dataset project to the reviewed production maintenance project", () => {
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      "refs/heads/production-release",
      "sourcing",
      productionTrainingDatasetProjectRef,
    ),
    true,
  );
});

test("provisions one expiring single-session dataset login without embedding its password", () => {
  assert.match(datasetLoginProvisioningSql, /provena_dataset_reader_login/u);
  assert.match(datasetLoginProvisioningSql, /connection limit 1 /u);
  assert.match(
    datasetLoginProvisioningSql,
    /valid until %L',\n\s+pg_catalog\.current_setting\('provena\.dataset_password'\),\n\s+pg_catalog\.now\(\) \+ interval '4 hours'/u,
  );
  assert.match(
    datasetLoginProvisioningSql,
    /grant provena_dataset_reader to provena_dataset_reader_login\n\s+with admin false, inherit true, set false;/u,
  );
  assert.match(datasetLoginProvisioningSql, /statement_timeout = '25min'/u);
  assert.match(datasetLoginProvisioningSql, /lock_timeout = '5s'/u);
  assert.match(
    datasetLoginProvisioningSql,
    /idle_in_transaction_session_timeout = '30min'/u,
  );
  assert.match(datasetLoginProvisioningSql, /role_row\.rolsuper/u);
  assert.match(datasetLoginProvisioningSql, /role_row\.rolbypassrls/u);
  assert.match(datasetLoginProvisioningSql, /unexpected memberships/u);
  assert.doesNotMatch(datasetLoginProvisioningSql, /dataset-secret/u);
  assert.doesNotMatch(datasetLoginProvisioningSql, /provena_backup/u);
});

test("revokes login, password and membership and refuses an open session", () => {
  assert.match(datasetLoginRevocationSql, /pg_stat_activity/u);
  assert.match(
    datasetLoginRevocationSql,
    /usename = 'provena_dataset_reader_login'/u,
  );
  assert.match(datasetLoginRevocationSql, /raise exception/u);
  assert.match(
    datasetLoginRevocationSql,
    /with nologin password null valid until ''-infinity''/u,
  );
  assert.match(
    datasetLoginRevocationSql,
    /revoke provena_dataset_reader from provena_dataset_reader_login/u,
  );
});

test("checks the bounded expiry and the reader's function authority with the server clock", () => {
  assert.match(
    datasetLoginHealthSql,
    /login_role\.rolvaliduntil > pg_catalog\.now\(\)\n\s+and login_role\.rolvaliduntil <= pg_catalog\.now\(\) \+ interval '4 hours'/u,
  );
  assert.match(
    datasetLoginHealthSql,
    /private\.record_training_dataset_release/u,
  );
  assert.match(
    datasetLoginHealthSql,
    /private\.company_training_use_allowed_at/u,
  );
  assert.match(datasetLoginHealthSql, /private\.current_schema_state\(\)/u);
  assert.match(datasetLoginHealthSql, /app\.current_backup_schema_state\(\)/u);
  assert.equal(datasetLoginPeopleProbeSql, "select id from app.people limit 0");
});

test("accepts only the exact healthy login row", () => {
  assert.equal(datasetLoginHealthIsExpected([healthyRow]), true);
  assert.equal(datasetLoginHealthIsExpected([]), false);
  assert.equal(datasetLoginHealthIsExpected([healthyRow, healthyRow]), false);
  const unsafe: readonly Partial<DatasetLoginHealthRow>[] = [
    { role_connection_limit: 2 },
    { role_connection_limit: -1 },
    { role_valid_until_bounded: false },
    { role_superuser: true },
    { role_bypass_rls: true },
    { role_inherit: false },
    { direct_membership_count: 2 },
    { dataset_reader_membership: false },
    { private_schema_usage: false },
    { schema_metadata_select: true },
    { release_door_execute: false },
    { consent_helper_execute: false },
    { runtime_schema_state_execute: true },
    { current_revision: "20260828111059" },
    { minimum_runtime_revision: null },
    { statement_timeout_ms: 0 },
    { lock_timeout_ms: 0 },
    { idle_transaction_timeout_ms: 0 },
  ];
  for (const override of unsafe) {
    assert.equal(
      datasetLoginHealthIsExpected([{ ...healthyRow, ...override }]),
      false,
      JSON.stringify(override),
    );
  }
});

test("provisions or revokes only for an explicit production target", async () => {
  const { calls, dependencies, output } = recordingDependencies();
  assert.equal(
    await runDatasetDatabaseProvisioningCli(["production"], dependencies),
    0,
  );
  assert.equal(
    await runDatasetDatabaseProvisioningCli(
      ["--", "production", "--revoke"],
      dependencies,
    ),
    0,
  );
  assert.deepEqual(calls, ["provision", "revoke"]);
  assert.deepEqual(output, [
    "Production dataset reader login provisioned.",
    "Production dataset reader login revoked.",
  ]);
});

test("refuses every other argument shape before loading configuration", async () => {
  for (const arguments_ of [
    [],
    ["staging"],
    ["local"],
    ["--revoke"],
    ["--revoke", "production"],
    ["production", "--force"],
    ["production", "--revoke", "--revoke"],
    ["staging", "--revoke"],
  ]) {
    let loaded = false;
    const { calls, dependencies, output } = recordingDependencies({
      loadConfig: () => {
        loaded = true;
        return config;
      },
    });
    assert.equal(
      await runDatasetDatabaseProvisioningCli(arguments_, dependencies),
      2,
      arguments_.join(" "),
    );
    assert.equal(loaded, false);
    assert.deepEqual(calls, []);
    assert.deepEqual(output, [
      "Usage: pnpm dataset:database:provision -- production [--revoke]",
    ]);
  }
});

test("exits with one content-free line for a local or staging target", async () => {
  const targets = {
    local: {
      APP_ENV: "local",
      DATASET_DATABASE_URL:
        "postgresql://provena_dataset_reader_login:fake-local-only@127.0.0.1:54322/postgres?sslmode=disable",
      DIRECT_URL:
        "postgresql://postgres:postgres@127.0.0.1:54322/postgres?sslmode=disable",
      SUPABASE_PROJECT_REF: "provenaoslocal000000",
    },
    staging: {
      APP_ENV: "staging",
      DATASET_DATABASE_URL:
        "postgresql://provena_dataset_reader_login.abcdefghijklmnopqrst:staging-dataset-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require",
      DIRECT_URL:
        "postgresql://postgres.abcdefghijklmnopqrst:staging-owner-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require",
      SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst",
    },
    "staging with production APP_ENV": {
      APP_ENV: "production",
      DATASET_DATABASE_URL:
        "postgresql://provena_dataset_reader_login.abcdefghijklmnopqrst:staging-dataset-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require",
      DIRECT_URL:
        "postgresql://postgres.abcdefghijklmnopqrst:staging-owner-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require",
      SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst",
    },
  } as const;
  for (const [label, environment] of Object.entries(targets)) {
    for (const arguments_ of [["production"], ["production", "--revoke"]]) {
      const { calls, dependencies, output } = recordingDependencies({
        loadConfig: () => parseDatasetDatabaseProvisioningEnv(environment),
      });
      assert.equal(
        await runDatasetDatabaseProvisioningCli(arguments_, dependencies),
        1,
        label,
      );
      assert.deepEqual(calls, [], label);
      assert.deepEqual(output, [failureLine], label);
    }
  }
});

test("maps provisioning and revocation failures to one fixed line", async () => {
  for (const arguments_ of [["production"], ["production", "--revoke"]]) {
    const { dependencies, output } = recordingDependencies({
      provision: async () => {
        throw new Error("database-secret");
      },
      revoke: async () => {
        throw new Error("dataset reader login has an open session");
      },
    });
    assert.equal(
      await runDatasetDatabaseProvisioningCli(arguments_, dependencies),
      1,
    );
    assert.deepEqual(output, [failureLine]);
  }
});
