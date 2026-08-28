import assert from "node:assert/strict";
import test from "node:test";

import type { Client } from "pg";

import {
  parseProductionBackupClassification,
  readDatabaseTableInventory,
  readProductionBackupClassification,
  verifyDatabaseBackupClassification,
  type DatabaseTableInventoryRow,
} from "./classification.js";

const schemaRevisionRow: DatabaseTableInventoryRow = {
  backup_restrictive_filter: false,
  backup_select: false,
  backup_select_policy: false,
  name: "app.schema_revisions",
  row_security: true,
};

test("loads the checked production classification", () => {
  assert.deepEqual(readProductionBackupClassification(), {
    databaseTables: [
      {
        disposition: "migration-recreated",
        name: "app.schema_revisions",
      },
    ],
    formatVersion: 1,
    storageBuckets: [],
  });
});

test("requires sorted, unique, exact classification records", () => {
  for (const invalid of [
    {},
    { databaseTables: [], formatVersion: 2, storageBuckets: [] },
    {
      databaseTables: [
        { disposition: "exported", name: "app.z_table" },
        { disposition: "exported", name: "app.a_table" },
      ],
      formatVersion: 1,
      storageBuckets: [],
    },
    {
      databaseTables: [
        { disposition: "exported", name: "app.table" },
        { disposition: "excluded", name: "app.table" },
      ],
      formatVersion: 1,
      storageBuckets: [],
    },
    {
      databaseTables: [],
      formatVersion: 1,
      storageBuckets: [{ disposition: "exported", name: "../bucket" }],
    },
  ]) {
    assert.throws(() => parseProductionBackupClassification(invalid));
  }
});

test("requires every live app table to have one disposition", () => {
  const classification = readProductionBackupClassification();
  assert.deepEqual(
    verifyDatabaseBackupClassification(classification, [schemaRevisionRow]),
    {
      excludedTables: ["app.schema_revisions"],
      exportedTables: [],
    },
  );
  assert.throws(() =>
    verifyDatabaseBackupClassification(classification, [
      { ...schemaRevisionRow, name: "app.new_feature_table" },
      schemaRevisionRow,
    ]),
  );
});

test("requires grants and a read-all policy for exported RLS tables", () => {
  const classification = parseProductionBackupClassification({
    databaseTables: [{ disposition: "exported", name: "app.feature_records" }],
    formatVersion: 1,
    storageBuckets: [],
  });
  const row: DatabaseTableInventoryRow = {
    backup_restrictive_filter: false,
    backup_select: true,
    backup_select_policy: true,
    name: "app.feature_records",
    row_security: true,
  };

  assert.deepEqual(verifyDatabaseBackupClassification(classification, [row]), {
    excludedTables: [],
    exportedTables: ["app.feature_records"],
  });
  assert.throws(() =>
    verifyDatabaseBackupClassification(classification, [
      { ...row, backup_select: false },
    ]),
  );
  assert.throws(() =>
    verifyDatabaseBackupClassification(classification, [
      { ...row, backup_select_policy: false },
    ]),
  );
  assert.throws(() =>
    verifyDatabaseBackupClassification(classification, [
      { ...row, backup_restrictive_filter: true },
    ]),
  );
});

test("reads the exact app-table and backup-policy inventory", async () => {
  let queryText = "";
  const rows = [schemaRevisionRow];
  const client = {
    query: async (text: string) => {
      queryText = text;
      return { rows };
    },
  } as unknown as Pick<Client, "query">;
  const result = await readDatabaseTableInventory(client);

  assert.equal(result, rows);
  assert.match(queryText, /namespace\.nspname = 'app'/u);
  assert.match(queryText, /has_table_privilege/u);
  assert.match(queryText, /policy_role\.rolname = 'provena_backup'/u);
  assert.match(queryText, /policy\.polpermissive/u);
  assert.match(queryText, /0::oid = any\(policy\.polroles\)/u);
});
