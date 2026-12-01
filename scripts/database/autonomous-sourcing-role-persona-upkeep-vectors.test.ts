import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * PRO-786. PostgreSQL and TypeScript read the same approval bar, exhaustion rule, new-cluster rule and
 * run trigger map. The pgTAP suite carries the vector file as a literal because SQL cannot read a
 * file, so this test fails when the literal differs from the domain package's JSON, which its own
 * test runs through the TypeScript rules.
 */
const suite = new URL(
  "../../supabase/tests/368_autonomous_sourcing_role_persona_upkeep.test.sql",
  import.meta.url,
);
const vectors = new URL(
  "../../packages/domain/src/autonomous-sourcing/role-persona-upkeep.vectors.json",
  import.meta.url,
);

function literalOf(sql: string, tag: string): unknown {
  const block = new RegExp(
    `\\$${tag}\\$\\n([\\s\\S]*?)\\n\\$${tag}\\$`,
    "u",
  ).exec(sql)?.[1];
  assert.ok(block, `the SQL executor must carry the ${tag} literal`);
  return JSON.parse(block);
}

test("PostgreSQL and TypeScript execute exactly the same persona upkeep vectors", async () => {
  const [sql, source] = await Promise.all([
    readFile(suite, "utf8"),
    readFile(vectors, "utf8"),
  ]);
  assert.deepEqual(literalOf(sql, "upkeep_vectors"), JSON.parse(source));
});

test("the SQL executor runs every section the database evaluates", async () => {
  const sql = await readFile(suite, "utf8");
  for (const section of ["lowApproval", "exhausted", "clusterNew", "reasons"]) {
    assert.ok(
      sql.includes(`upkeep_vectors.v -> '${section}'`),
      `the suite runs the ${section} vectors`,
    );
  }
});
