import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingExclusionKinds,
  autonomousSourcingExclusionLegalSuffixes,
  autonomousSourcingExclusionOrigins,
} from "@provena/domain";

/**
 * PRO-641. The exclusion kinds and origins are written in the domain package and
 * in the CHECKs of the exclusion table, and the legal words a company name drops
 * are written in the domain package and in the SQL name key. Nothing generates one
 * from the other, so this test reads the newest migration that defines each and
 * fails when it differs from the domain tuple, in order. A new kind, origin or
 * word extends all of them together.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function newestMigrationContaining(
  ...needles: readonly string[]
): Promise<string> {
  const names = (await readdir(migrationsUrl))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .reverse();
  for (const name of names) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    if (needles.every((needle) => sql.includes(needle))) return sql;
  }
  throw new Error(`No migration contains ${needles.join(" and ")}.`);
}

function checkedValues(
  sql: string,
  constraint: string,
  column: string,
): readonly string[] {
  const list = new RegExp(
    `${constraint} check \\(\\s*${column} in \\(([^)]+)\\)`,
    "u",
  ).exec(sql);
  assert.ok(list, `the ${constraint} check is present`);
  return Array.from(list[1]!.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!);
}

test("the exclusion table accepts exactly the domain's kinds, in order", async () => {
  const sql = await newestMigrationContaining(
    "create table app.autonomous_sourcing_exclusions",
  );
  assert.deepEqual(
    checkedValues(sql, "autonomous_sourcing_exclusions_kind_check", "kind"),
    [...autonomousSourcingExclusionKinds],
  );
});

test("the exclusion table accepts exactly the domain's origins, in order", async () => {
  const sql = await newestMigrationContaining(
    "create table app.autonomous_sourcing_exclusions",
  );
  assert.deepEqual(
    checkedValues(sql, "autonomous_sourcing_exclusions_origin_check", "origin"),
    [...autonomousSourcingExclusionOrigins],
  );
});

test("the SQL name key drops exactly the domain's legal words, in order", async () => {
  const sql = await newestMigrationContaining(
    "create function private.autonomous_sourcing_company_name_key(",
    "$legal_suffixes$",
  );
  const literal = /\$legal_suffixes\$([a-z,]+)\$legal_suffixes\$/u.exec(sql);
  assert.ok(literal, "the legal words literal is present");
  assert.deepEqual(literal[1]!.split(","), [
    ...autonomousSourcingExclusionLegalSuffixes,
  ]);
});

test("the kind and origin pairs the table enforces match the domain's writers", async () => {
  const sql = await newestMigrationContaining(
    "create table app.autonomous_sourcing_exclusions",
  );
  for (const pair of [
    "kind <> 'client_self' or origin = 'system'",
    "kind <> 'member_added' or origin = 'member'",
    "kind <> 'client_affiliate' or origin = 'agent'",
  ]) {
    assert.ok(sql.includes(pair), `the table pairs ${pair}`);
  }
  assert.deepEqual([...autonomousSourcingExclusionKinds].slice(0, 3), [
    "client_self",
    "client_affiliate",
    "member_added",
  ]);
});
