import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { withDeferredRecoveryForeignKeys } from "./recovery-foreign-keys.js";

/** Exercises commit-time enforcement in a private scratch database, including
 * rollback and restoration of statement-time checks after a rejected archive. */
export async function verifyRecoveryForeignKeyTransactions(
  admin: Client,
): Promise<void> {
  const name = `provena_recovery_${randomUUID().replaceAll("-", "")}`;
  const connection = new URL(resolveLocalDatabaseConnectionUrl());
  connection.username = "supabase_admin";
  connection.pathname = `/${name}`;
  const target = new Client({
    connectionString: connection.toString(),
    application_name: "provena_recovery_constraint_smoke",
  });
  let created = false;
  let connected = false;
  const isForeignKeyViolation = (error: unknown) =>
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23503";
  try {
    await admin.query(`create database "${name}" template template0`);
    created = true;
    await target.connect();
    connected = true;
    await target.query("create schema app authorization provena_migrator");
    await target.query("set role provena_migrator");
    await target.query(
      "create table app.parent (id integer primary key, child_id integer not null)",
    );
    await target.query(
      "create table app.child (id integer primary key, parent_id integer not null references app.parent(id) deferrable initially immediate)",
    );
    await target.query(
      "alter table app.parent add constraint parent_child_fkey foreign key(child_id) references app.child(id) not deferrable",
    );
    await target.query("reset role");
    await withDeferredRecoveryForeignKeys(target, async () => {
      await target.query("begin");
      try {
        await target.query("insert into app.parent values (1,1)");
        await target.query("insert into app.child values (1,1)");
        await target.query("commit");
      } catch (error) {
        await target.query("rollback");
        throw error;
      }
    });
    let reachedCommit = false;
    await assert.rejects(
      withDeferredRecoveryForeignKeys(target, async () => {
        await target.query("begin");
        try {
          await target.query("insert into app.parent values (2,999)");
          reachedCommit = true;
          await target.query("commit");
        } catch (error) {
          await target.query("rollback");
          throw error;
        }
      }),
      isForeignKeyViolation,
    );
    assert.equal(reachedCommit, true);
    await assert.rejects(
      target.query("insert into app.parent values (3,999)"),
      isForeignKeyViolation,
    );
    const counts = await target.query<{
      parents: number;
      children: number;
      disabled_triggers: number;
    }>(`select
      (select count(*)::integer from app.parent) as parents,
      (select count(*)::integer from app.child) as children,
      (select count(*)::integer from pg_catalog.pg_trigger where tgenabled='D') as disabled_triggers`);
    assert.deepEqual(counts.rows, [
      { parents: 1, children: 1, disabled_triggers: 0 },
    ]);
  } finally {
    try {
      if (connected) await target.end();
    } finally {
      if (created) await admin.query(`drop database "${name}" with (force)`);
    }
  }
}
