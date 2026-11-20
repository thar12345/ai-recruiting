import assert from "node:assert/strict";
import test from "node:test";

import { withRecoverySnapshotData } from "./recovery-snapshot-triggers.js";

function catalog() {
  const original = ["O", "A", "R", "D"].map((enabled, index) => ({
    table_name: "versions",
    trigger_name: `validate_${index}`,
    enabled,
    definition: `synthetic definition ${index}`,
  }));
  const rows = structuredClone(original);
  const statements: string[] = [];
  let populated = false;
  const client = {
    async query(sql: string) {
      statements.push(sql);
      if (sql.includes("from pg_catalog.pg_trigger")) {
        assert.match(sql, /not trigger_row.tgisinternal/u);
        assert.match(sql, /trigger_row.tgconstraint=0/u);
        assert.match(sql, /\(trigger_row.tgtype & 4\)=4/u);
        return { rows: structuredClone(rows) };
      }
      if (sql.includes("from pg_catalog.pg_constraint")) return { rows: [] };
      if (sql.startsWith("select exists")) return { rows: [{ populated }] };
      const match =
        /^alter table app\."versions" (disable|enable always|enable) trigger "(validate_[0-3])"$/u.exec(
          sql,
        );
      if (match) {
        const row = rows.find((item) => item.trigger_name === match[2]);
        assert.ok(row);
        row.enabled =
          match[1] === "disable"
            ? "D"
            : match[1] === "enable always"
              ? "A"
              : "O";
      }
      return { rows: [] };
    },
  };
  return {
    original,
    rows,
    statements,
    client,
    populate: () => {
      populated = true;
    },
  };
}

test("suspends ordinary INSERT replay and restores every original trigger mode", async () => {
  const c = catalog();
  assert.equal(
    await withRecoverySnapshotData(c.client, async () => {
      assert.deepEqual(
        c.rows.map((item) => item.enabled),
        ["D", "D", "R", "D"],
      );
      return "restored";
    }),
    "restored",
  );
  assert.deepEqual(c.rows, c.original);
  assert.equal(
    c.statements.filter((sql) => sql.startsWith("alter table")).length,
    4,
  );
  assert.equal(
    c.statements.filter((sql) => sql.startsWith("select exists")).length,
    1,
  );
});

test("restores triggers when the archive transaction is rejected", async () => {
  const c = catalog();
  await assert.rejects(
    withRecoverySnapshotData(c.client, async () => {
      throw new Error("archive_refused");
    }),
    /archive_refused/u,
  );
  assert.deepEqual(c.rows, c.original);
});

test("refuses populated targets before changing enforcement or invoking the restore", async () => {
  const c = catalog();
  c.populate();
  let invoked = false;
  await assert.rejects(
    withRecoverySnapshotData(c.client, async () => {
      invoked = true;
    }),
    /must be empty/u,
  );
  assert.equal(invoked, false);
  assert.ok(c.statements.every((sql) => sql.startsWith("select")));
});

test("refuses malformed catalog identifiers before executing DDL", async () => {
  const statements: string[] = [];
  await assert.rejects(
    withRecoverySnapshotData(
      {
        async query(sql: string) {
          statements.push(sql);
          return {
            rows: [
              {
                table_name: 'versions"; drop schema app',
                trigger_name: "guard",
                enabled: "O",
                definition: "synthetic",
              },
            ],
          };
        },
      },
      async () => {
        throw new Error("unexpected_restore");
      },
    ),
    /inventory is invalid/u,
  );
  assert.equal(statements.length, 1);
});

test("refuses success if a trigger definition changed during restoration", async () => {
  const c = catalog();
  await assert.rejects(
    withRecoverySnapshotData(c.client, async () => {
      c.rows[0]!.definition = "changed definition";
    }),
    /inventory was not restored/u,
  );
});
