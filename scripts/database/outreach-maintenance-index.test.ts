import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "pg";
import { stagingMigrationReplaySql } from "../backup/staging-maintenance-restore.js";
import { readCheckedMigrationInventory } from "./checked-migration-inventory.js";
import { migrationBodyStatements } from "./migration-transaction.js";
import {
  applyOutreachIndexMigration,
  outreachIndexMigrationBody,
  outreachIndexMigrationVersion,
} from "./outreach-maintenance-index.js";

test("Outreach maintenance index execution", async (t) => {
  const inventory = await readCheckedMigrationInventory();
  const index = inventory.findIndex(
    (migration) => migration.version === outreachIndexMigrationVersion,
  );
  const migration = inventory[index]!;
  // The maintenance is pinned to the October 28 head it was reviewed for. The
  // checked inventory has moved past it, so the reviewed inventory is the
  // prefix that ends at that head; the full inventory is refused.
  const reviewedHead = "20261028000544";
  const reviewedInventory = inventory.slice(
    0,
    inventory.findIndex((entry) => entry.version === reviewedHead) + 1,
  );
  const indexStatement = migration.statements[5]!;
  const sourceState = {
    current_revision: "20261026070456",
    minimum_runtime_revision: "20261021042258",
  };

  function harness(
    options: {
      applied?: boolean;
      historyLength?: number;
      corruptHistory?: boolean;
      failAt?: string;
      incorrectPostcondition?: boolean;
      state?: typeof sourceState;
    } = {},
  ) {
    const calls: { sql: string; parameters?: readonly unknown[] }[] = [];
    const client = new Client();
    let schemaReads = 0;
    Object.defineProperty(client, "query", {
      value: async (sql: string, parameters?: readonly unknown[]) => {
        calls.push({
          sql,
          ...(parameters === undefined ? {} : { parameters }),
        });
        if (sql === options.failAt) throw new Error("synthetic failure");
        if (sql.startsWith("select version, name, statements")) {
          const rows = inventory
            .slice(
              0,
              options.historyLength ?? index + (options.applied ? 1 : 0),
            )
            .map((entry) => ({
              version: entry.version,
              name: entry.name,
              statements: entry.statements,
            }));
          if (options.corruptHistory) rows[0]!.statements = ["altered history"];
          return { rows };
        }
        if (sql.includes("from private.current_schema_state()")) {
          schemaReads++;
          return {
            rows: [
              schemaReads === 1
                ? (options.state ?? {
                    ...sourceState,
                    current_revision: options.applied
                      ? outreachIndexMigrationVersion
                      : sourceState.current_revision,
                  })
                : {
                    ...sourceState,
                    current_revision: options.incorrectPostcondition
                      ? sourceState.current_revision
                      : outreachIndexMigrationVersion,
                  },
            ],
          };
        }
        return { rows: [] };
      },
    });
    return { client, calls };
  }

  await t.test(
    "only the immutable LinkedIn index receives the bounded execution budget",
    () => {
      const body = outreachIndexMigrationBody(migration);
      const position = body.indexOf(indexStatement);
      assert.equal(body[position - 1], "set local statement_timeout = '120s'");
      assert.equal(body[position + 1], "set local statement_timeout = '30s'");
      assert.deepEqual(
        body.filter((_, i) => i !== position - 1 && i !== position + 1),
        migrationBodyStatements(migration),
      );
      assert.ok(body.includes("set local lock_timeout = '5s'"));
      assert.throws(() =>
        outreachIndexMigrationBody({ ...migration, version: "20261026182754" }),
      );
      assert.throws(() =>
        outreachIndexMigrationBody({ ...migration, name: "different" }),
      );
      assert.throws(() =>
        outreachIndexMigrationBody({
          ...migration,
          statements: [...migration.statements, "select 1"],
        }),
      );
    },
  );

  await t.test(
    "refuses the exact pending migration once the checked head moves past the pinned target",
    async () => {
      const refused = harness();
      await assert.rejects(
        applyOutreachIndexMigration(refused.client, inventory),
      );
      assert.deepEqual(refused.calls, []);
    },
  );

  await t.test(
    "applies the exact pending migration and commits its unchanged ledger atomically for the reviewed inventory",
    async () => {
      const { client, calls } = harness();
      assert.equal(
        await applyOutreachIndexMigration(client, reviewedInventory),
        "applied",
      );
      const sql = calls.map((call) => call.sql);
      assert.equal(sql[0], "begin");
      assert.equal(sql.at(-1), "commit");
      assert.equal(
        sql.filter((statement) => statement === indexStatement).length,
        1,
      );
      assert.ok(
        sql.indexOf(
          "lock table supabase_migrations.schema_migrations in share row exclusive mode",
        ) < sql.indexOf(indexStatement),
      );
      const ledger = calls.find((call) =>
        call.sql.startsWith("insert into supabase_migrations"),
      );
      assert.deepEqual(ledger?.parameters, [
        migration.version,
        migration.name,
        migration.statements,
      ]);
      assert.equal(sql.includes("rollback"), false);
    },
  );

  await t.test(
    "refuses an already applied exact migration once the checked head moves past the pinned target",
    async () => {
      const refused = harness({ applied: true });
      await assert.rejects(
        applyOutreachIndexMigration(refused.client, inventory),
      );
      assert.deepEqual(refused.calls, []);
    },
  );

  await t.test(
    "an already applied exact migration is not replayed for the reviewed inventory",
    async () => {
      const { client, calls } = harness({ applied: true });
      assert.equal(
        await applyOutreachIndexMigration(client, reviewedInventory),
        "already_applied",
      );
      assert.equal(calls.at(-1)?.sql, "commit");
      assert.equal(
        calls.some(
          (call) =>
            call.sql === indexStatement || call.sql.startsWith("insert into"),
        ),
        false,
      );
    },
  );

  await t.test(
    "refuses a fully migrated retry once the checked head moves past the pinned target",
    async () => {
      const refused = harness({
        historyLength: inventory.length,
        state: {
          current_revision: "20261028000544",
          minimum_runtime_revision: "20261028000544",
        },
      });
      await assert.rejects(
        applyOutreachIndexMigration(refused.client, inventory),
      );
      assert.deepEqual(refused.calls, []);
    },
  );

  await t.test(
    "a fully migrated retry performs no DDL or ledger writes for the reviewed inventory",
    async () => {
      const { client, calls } = harness({
        historyLength: reviewedInventory.length,
        state: {
          current_revision: "20261028000544",
          minimum_runtime_revision: "20261028000544",
        },
      });
      assert.equal(
        await applyOutreachIndexMigration(client, reviewedInventory),
        "already_applied",
      );
      assert.equal(calls.at(-1)?.sql, "commit");
      assert.equal(
        calls.some(
          (call) =>
            call.sql === indexStatement || call.sql.startsWith("insert into"),
        ),
        false,
      );
    },
  );

  await t.test(
    "production snapshot rehearsal preserves the ledger while using the same budget",
    () => {
      const replay = stagingMigrationReplaySql(migration, true);
      assert.ok(replay.includes("set local statement_timeout = '120s'"));
      assert.equal(
        replay
          .slice(replay.indexOf("insert into supabase_migrations"))
          .includes("120s"),
        false,
      );
      assert.equal(
        stagingMigrationReplaySql(migration).includes("120s"),
        false,
      );
    },
  );

  for (const failure of [
    { historyLength: index - 1 },
    { corruptHistory: true },
    { state: { ...sourceState, current_revision: "20261026182752" } },
    { state: { ...sourceState, minimum_runtime_revision: "20261028000544" } },
  ]) {
    await t.test(
      `refuses unreviewed source state before DDL: ${JSON.stringify(failure)}`,
      async () => {
        const { client, calls } = harness(failure);
        await assert.rejects(
          applyOutreachIndexMigration(client, reviewedInventory),
        );
        assert.equal(calls.at(-1)?.sql, "rollback");
        assert.equal(
          calls.some((call) => call.sql === indexStatement),
          false,
        );
      },
    );
  }

  for (const failAt of [
    indexStatement,
    "set local statement_timeout = '30s'",
    "reset search_path",
    "insert into supabase_migrations.schema_migrations(version, name, statements)\n       values ($1, $2, $3)",
  ]) {
    await t.test(
      `rolls back a failed migration statement: ${failAt.slice(0, 40)}`,
      async () => {
        const { client, calls } = harness({ failAt });
        await assert.rejects(
          applyOutreachIndexMigration(client, reviewedInventory),
        );
        assert.equal(calls.at(-1)?.sql, "rollback");
        assert.equal(
          calls.some((call) => call.sql === "commit"),
          false,
        );
      },
    );
  }

  await t.test(
    "a failed schema postcondition rolls back without recording the migration",
    async () => {
      const { client, calls } = harness({ incorrectPostcondition: true });
      await assert.rejects(
        applyOutreachIndexMigration(client, reviewedInventory),
      );
      assert.equal(calls.at(-1)?.sql, "rollback");
      assert.equal(
        calls.some((call) => call.sql.startsWith("insert into")),
        false,
      );
    },
  );

  await t.test(
    "does not admit a later target or a modified migration",
    async () => {
      for (const changed of [
        inventory,
        reviewedInventory.slice(0, -1),
        reviewedInventory.map((entry) =>
          entry.version === migration.version
            ? { ...entry, statements: ["select 1"] }
            : entry,
        ),
      ]) {
        const { client, calls } = harness();
        await assert.rejects(applyOutreachIndexMigration(client, changed));
        assert.deepEqual(calls, []);
      }
    },
  );
});
