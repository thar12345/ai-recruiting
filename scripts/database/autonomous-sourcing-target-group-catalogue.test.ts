import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { autonomousSourcingTargetSourceGroups } from "@provena/domain";

/**
 * PRO-639. The target source groups are written in the domain package, in the
 * order helper that the screen and the cycle planner share, and in the CHECKs of
 * the two tables that hold a group. Nothing generates one from the other, so this
 * test reads the newest migration that defines each literal and fails when it
 * differs from the domain tuple, in order. A new group extends all four together.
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

function checkedGroups(sql: string, constraint: string): readonly string[] {
  const list = new RegExp(
    `${constraint} check \\(\\s*source_group in \\(([^)]+)\\)`,
    "u",
  ).exec(sql);
  assert.ok(list, `the ${constraint} check is present`);
  return Array.from(list[1]!.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!);
}

test("the order helper ranks the groups in the domain's order", async () => {
  const sql = await newestMigrationContaining(
    "create function private.autonomous_sourcing_target_group_rank(",
    "$groups$",
  );
  const literal = /\$groups\$([a-z_,]+)\$groups\$/u.exec(sql);
  assert.ok(literal, "the groups literal is present");
  assert.deepEqual(literal[1]!.split(","), [
    ...autonomousSourcingTargetSourceGroups,
  ]);
});

test("the sources table accepts exactly the domain's groups, in order", async () => {
  const sql = await newestMigrationContaining(
    "autonomous_sourcing_target_company_sources_group_check",
  );
  assert.deepEqual(
    checkedGroups(
      sql,
      "autonomous_sourcing_target_company_sources_group_check",
    ),
    [...autonomousSourcingTargetSourceGroups],
  );
});

test("the targets table accepts exactly the domain's groups, in order", async () => {
  const sql = await newestMigrationContaining(
    "autonomous_sourcing_target_companies_source_group_check",
  );
  assert.deepEqual(
    checkedGroups(
      sql,
      "autonomous_sourcing_target_companies_source_group_check",
    ),
    [...autonomousSourcingTargetSourceGroups],
  );
});
