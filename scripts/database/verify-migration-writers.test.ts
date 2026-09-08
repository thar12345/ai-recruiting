import assert from "node:assert/strict";
import test from "node:test";

import { findUnwrittenColumns } from "./verify-migration-writers.ts";

const table = `
create table app.handoffs (
  message_id uuid primary key,
  state text not null default 'pending',
  attempt integer not null,
  last_error_code text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint handoffs_attempt_check check (
    attempt >= 0 and state <> ''),
);
`;

test("names every column nothing writes", () => {
  assert.deepEqual(findUnwrittenColumns(table), [
    { column: "attempt", table: "app.handoffs" },
    { column: "last_error_code", table: "app.handoffs" },
    { column: "message_id", table: "app.handoffs" },
  ]);
});

test("counts an insert column list as a writer", () => {
  const written = `${table}
create function private.f() returns void language sql as $$
  insert into app.handoffs (message_id, attempt, last_error_code)
  values (null, 0, null);
$$;`;
  assert.deepEqual(findUnwrittenColumns(written), []);
});

test("counts an update assignment as a writer", () => {
  const written = `${table}
create function private.f() returns void language sql as $$
  update app.handoffs
  set attempt = 1, last_error_code = 'x', message_id = null where true;
$$;`;
  assert.deepEqual(findUnwrittenColumns(written), []);
});

/**
 * The defect this check exists to find, in the form that made it hard: a first
 * version pooled written names across every table, so one table's column read as
 * written because another table has a column of that name.
 */
test("does not accept a write to a different table's column of the same name", () => {
  const other = `${table}
create table app.deliveries (
  id uuid primary key,
  last_error_code text
);
create function private.f() returns void language sql as $$
  update app.deliveries set last_error_code = 'x' where true;
$$;`;
  const unwritten = findUnwrittenColumns(other).map(({ column }) => column);
  assert.ok(unwritten.includes("last_error_code"));
});

/**
 * A constraint's continuation line often begins with a column name. Reading it
 * as a declaration produced a false positive that happened to name a real
 * defect, which is the most misleading kind.
 */
test("does not read a constraint continuation line as a declaration", () => {
  assert.equal(
    findUnwrittenColumns(table).some(({ column }) => column === "state"),
    false,
  );
});

test("treats a defaulted column as filled by the database", () => {
  const added = `${table}
alter table app.handoffs add column routing_id uuid not null default gen_random_uuid();
alter table app.handoffs add column owner_id uuid;`;
  const unwritten = findUnwrittenColumns(added).map(({ column }) => column);
  assert.equal(unwritten.includes("routing_id"), false);
  assert.ok(unwritten.includes("owner_id"));
});

test("accepts an explicit exemption for a column the database fills", () => {
  const exempt = new Map([
    ["app.handoffs", new Set(["attempt", "message_id"])],
  ]);
  assert.deepEqual(findUnwrittenColumns(table, exempt), [
    { column: "last_error_code", table: "app.handoffs" },
  ]);
});
