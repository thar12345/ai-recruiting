import assert from "node:assert/strict";
import test from "node:test";

import { withDeferredRecoveryForeignKeys } from "./recovery-foreign-keys.js";

function catalog() {
  const original = [
    {
      table_name: "campaigns",
      constraint_name: "campaign_pin_fkey",
      deferrable: false,
      initially_deferred: false,
    },
    {
      table_name: "transitions",
      constraint_name: "transition_campaign_fkey",
      deferrable: true,
      initially_deferred: false,
    },
    {
      table_name: "versions",
      constraint_name: "version_campaign_fkey",
      deferrable: true,
      initially_deferred: true,
    },
  ];
  const rows = structuredClone(original);
  const statements: string[] = [];
  return {
    original,
    rows,
    statements,
    client: {
      async query(sql: string) {
        statements.push(sql);
        if (sql.startsWith("select")) return { rows: structuredClone(rows) };
        const altered =
          /^alter table app[.]"([a-z_]+)" alter constraint "([a-z_]+)" (.+)$/u.exec(
            sql,
          );
        if (altered) {
          const row = rows.find(
            (item) =>
              item.table_name === altered[1] &&
              item.constraint_name === altered[2],
          );
          assert.ok(row);
          row.deferrable = !altered[3]!.startsWith("not deferrable");
          row.initially_deferred = altered[3]!.endsWith("initially deferred");
        }
        return { rows: [] };
      },
    },
  };
}

test("defers circular references only during recovery and restores each original timing", async () => {
  const c = catalog();
  const result = await withDeferredRecoveryForeignKeys(c.client, async () => {
    assert.ok(c.rows.every((key) => key.deferrable && key.initially_deferred));
    return "restored";
  });
  assert.equal(result, "restored");
  assert.deepEqual(c.rows, c.original);
  assert.equal(
    c.statements.filter((sql) => sql.startsWith("alter table")).length,
    4,
  );
  assert.ok(
    c.statements.every((sql) => !/disable|drop|replication_role/u.test(sql)),
  );
});

test("restores immediate enforcement after an archive transaction fails", async () => {
  const c = catalog();
  await assert.rejects(
    withDeferredRecoveryForeignKeys(c.client, async () => {
      throw new Error("restore_refused");
    }),
    /restore_refused/u,
  );
  assert.deepEqual(c.rows, c.original);
});

test("refuses malformed catalog identifiers before altering constraints or restoring data", async () => {
  let called = false;
  const statements: string[] = [];
  await assert.rejects(
    withDeferredRecoveryForeignKeys(
      {
        async query(sql: string) {
          statements.push(sql);
          return {
            rows: [
              {
                table_name: 'campaigns"; drop schema app',
                constraint_name: "pin_fkey",
                deferrable: false,
                initially_deferred: false,
              },
            ],
          };
        },
      },
      async () => {
        called = true;
      },
    ),
    /inventory is invalid/u,
  );
  assert.equal(called, false);
  assert.equal(statements.length, 1);
});

test("refuses success if the restored constraint inventory differs", async () => {
  const c = catalog();
  await assert.rejects(
    withDeferredRecoveryForeignKeys(c.client, async () => {
      c.rows.push({
        table_name: "unexpected",
        constraint_name: "unexpected_fkey",
        deferrable: true,
        initially_deferred: true,
      });
    }),
    /timing was not restored/u,
  );
});
