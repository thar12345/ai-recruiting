import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Client } from "pg";

import type { HostedDatabaseProvisioningConfig } from "../../packages/config/src/release.js";
import { verifiedPostgresConnection } from "../../packages/database/src/transport-security.js";
import type { MigrationFile } from "./migration-contract.js";
import { migrationBodyStatements } from "./migration-transaction.js";

export const outreachIndexMigrationVersion = "20261026182753";
const sourceRevision = "20261026070456";
const sourceFloor = "20261021042258";
const targetRevision = "20261028000544";
const statementsDigest =
  "2eaa104c1e24a6848ef90e65081c4f367c729bb4780186d242a7374ea0e26930";

/** The normalization expression takes about 50 seconds over the production
 * inventory. Give only this checked index a bounded maintenance budget; retain
 * the migration's lock timeout, other statement budgets and original ledger. */
export function outreachIndexMigrationBody(
  migration: MigrationFile,
): readonly string[] {
  assert.equal(migration.version, outreachIndexMigrationVersion);
  assert.equal(migration.name, "readable_slack_submission_profiles");
  assert.equal(
    createHash("sha256")
      .update(JSON.stringify(migration.statements))
      .digest("hex"),
    statementsDigest,
  );
  const index = migration.statements[5];
  assert.ok(index !== undefined);
  return migrationBodyStatements(migration).flatMap((statement) =>
    statement === index
      ? [
          "set local statement_timeout = '120s'",
          statement,
          "set local statement_timeout = '30s'",
        ]
      : [statement],
  );
}

/** Apply the exact pending prefix once. The original statements and revision
 * commit together, so interruption cannot leave a partial index or ledger row. */
export async function applyOutreachIndexMigration(
  client: Client,
  inventory: readonly MigrationFile[],
): Promise<"applied" | "already_applied"> {
  assert.equal(inventory.at(-1)?.version, targetRevision);
  const index = inventory.findIndex(
    (migration) => migration.version === outreachIndexMigrationVersion,
  );
  const migration = inventory[index];
  assert.ok(migration !== undefined && index > 0);
  assert.equal(inventory[index - 1]?.version, sourceRevision);
  const statements = outreachIndexMigrationBody(migration);

  await client.query("begin");
  try {
    await client.query("set local statement_timeout = '30s'");
    await client.query("set local lock_timeout = '5s'");
    await client.query(
      "lock table supabase_migrations.schema_migrations in share row exclusive mode",
    );
    const history = await client.query(
      `select version, name, statements
       from supabase_migrations.schema_migrations
       order by version collate pg_catalog."C"`,
    );
    assert.ok(history.rows.length >= index);
    assert.deepEqual(
      history.rows,
      inventory.slice(0, history.rows.length).map((entry) => ({
        version: entry.version,
        name: entry.name,
        statements: entry.statements,
      })),
    );
    await client.query("set local role provena_migrator");
    const state = await client.query(
      "select current_revision, minimum_runtime_revision from private.current_schema_state()",
    );
    const currentRevision = inventory[history.rows.length - 1]?.version;
    assert.deepEqual(state.rows, [
      {
        current_revision: currentRevision,
        minimum_runtime_revision:
          currentRevision === targetRevision ? targetRevision : sourceFloor,
      },
    ]);
    if (history.rows.length > index) {
      await client.query("commit");
      return "already_applied";
    }
    for (const statement of statements) await client.query(statement);
    await client.query("set local role provena_migrator");
    const migrated = await client.query(
      "select current_revision, minimum_runtime_revision from private.current_schema_state()",
    );
    assert.deepEqual(migrated.rows, [
      {
        current_revision: outreachIndexMigrationVersion,
        minimum_runtime_revision: sourceFloor,
      },
    ]);
    await client.query("reset role");
    await client.query(
      `insert into supabase_migrations.schema_migrations(version, name, statements)
       values ($1, $2, $3)`,
      [migration.version, migration.name, migration.statements],
    );
    await client.query("commit");
    return "applied";
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

export async function provisionOutreachIndexMigration(
  config: HostedDatabaseProvisioningConfig,
  inventory: readonly MigrationFile[],
): Promise<void> {
  assert.equal(config.environment, "production");
  const client = new Client({
    application_name: "provena_outreach_index_maintenance",
    ...verifiedPostgresConnection(config.directUrl),
    connectionTimeoutMillis: 10_000,
    query_timeout: 125_000,
  });
  try {
    await client.connect();
    await applyOutreachIndexMigration(client, inventory);
  } finally {
    await client.end();
  }
}
