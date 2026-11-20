import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { withRecoverySnapshotData } from "./recovery-snapshot-triggers.js";

export async function verifyRecoverySnapshotTriggers(
  admin: Client,
): Promise<void> {
  const name = `provena_recovery_${randomUUID().replaceAll("-", "")}`;
  const connection = new URL(resolveLocalDatabaseConnectionUrl());
  connection.username = "supabase_admin";
  connection.pathname = `/${name}`;
  const target = new Client({ connectionString: connection.toString() });
  let created = false;
  let connected = false;
  try {
    await admin.query(`create database "${name}" template template0`);
    created = true;
    await target.connect();
    connected = true;
    await target.query(`
      create schema app authorization provena_migrator;
      set role provena_migrator;
      create table app.jobs (id integer primary key);
      create table app.versions (id integer primary key, job_id integer not null references app.jobs(id));
      create table app.events (id integer primary key);
      create function app.validate_version() returns trigger language plpgsql as $fn$
      begin
        if not exists (select 1 from app.jobs where id=new.job_id) then
          raise exception using errcode='23514', message='Synthetic version lineage is invalid.';
        end if;
        return new;
      end $fn$;
      create trigger validate_version before insert on app.versions
        for each row execute function app.validate_version();
      create function app.emit_version_event() returns trigger language plpgsql as $fn$
      begin
        insert into app.events values (new.id);
        return new;
      end $fn$;
      create trigger emit_version_event after insert on app.versions
        for each row execute function app.emit_version_event();
      create function app.check_version_id() returns trigger language plpgsql as $fn$
      begin
        if new.id < 1 then
          raise exception using errcode='23514', message='Synthetic version ID is invalid.';
        end if;
        return new;
      end $fn$;
      create constraint trigger versions_positive after insert on app.versions
        deferrable initially deferred for each row execute function app.check_version_id();
      reset role;
    `);

    const restore = async (jobId: number) => {
      const constraints = await target.query<{ enabled: string }>(
        "select tgenabled as enabled from pg_catalog.pg_trigger where tgname='versions_positive'",
      );
      assert.deepEqual(constraints.rows, [{ enabled: "O" }]);
      await target.query("begin");
      try {
        await target.query("insert into app.versions values (1, $1)", [jobId]);
        await target.query("insert into app.jobs values (1)");
        await target.query("insert into app.events values (1)");
        await target.query("commit");
      } catch (error) {
        await target.query("rollback");
        throw error;
      }
    };
    await withRecoverySnapshotData(target, () => restore(1));
    const rows = await target.query<{ events: number; versions: number }>(
      `select (select count(*)::integer from app.events) as events,
        (select count(*)::integer from app.versions) as versions`,
    );
    assert.deepEqual(rows.rows, [{ events: 1, versions: 1 }]);
    await assert.rejects(
      target.query("insert into app.versions values (2, 999)"),
      { code: "23514" },
    );
    await target.query("insert into app.versions values (2, 1)");
    assert.equal(
      (await target.query("select 1 from app.events where id=2")).rowCount,
      1,
    );
    await target.query("truncate app.events, app.versions, app.jobs");
    await assert.rejects(
      withRecoverySnapshotData(target, () => restore(999)),
      {
        code: "23503",
      },
    );
    await assert.rejects(
      target.query("insert into app.versions values (3, 999)"),
      { code: "23514" },
    );
    assert.equal(
      (await target.query("select 1 from app.versions")).rowCount,
      0,
    );
    await assert.rejects(
      withRecoverySnapshotData(target, async () => {
        await target.query("begin");
        try {
          await target.query("insert into app.jobs values (1)");
          await target.query("insert into app.versions values (0, 1)");
          await target.query("commit");
        } catch (error) {
          await target.query("rollback");
          throw error;
        }
      }),
      { code: "23514" },
    );
  } finally {
    try {
      if (connected) await target.end();
    } finally {
      if (created) await admin.query(`drop database "${name}" with (force)`);
    }
  }
}
