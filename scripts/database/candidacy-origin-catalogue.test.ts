import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { candidacyOrigins } from "@provena/domain";

/**
 * PRO-637. The candidacy origins are written in the domain package and, as a
 * SQL literal, in the CHECK on `app.candidacies.origin`. Nothing generates one
 * from the other, so this test reads the newest migration that defines the
 * CHECK and fails when its list differs from the domain list.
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

test("the candidacy origin check lists exactly the domain's origins, in order", async () => {
  const sql = await newestMigrationContaining(
    "add constraint candidacies_origin_check check (",
  );
  const list =
    /add constraint candidacies_origin_check check \(\s*origin in \(([^)]+)\)\)/u.exec(
      sql,
    );
  assert.ok(list, "the origin check is present");
  assert.deepEqual(
    Array.from(list[1]!.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!),
    [...candidacyOrigins],
  );
});
