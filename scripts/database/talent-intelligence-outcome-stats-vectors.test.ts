import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * PRO-768. PostgreSQL and TypeScript read the same rate, the same overlap of seniority ranges and the same
 * grouping of reason codes. The pgTAP suite carries the vector file as a literal because SQL cannot read a
 * file, so this test fails when the literal differs from the domain package's JSON, which its own test runs
 * through the TypeScript functions.
 */
const suite = new URL(
  "../../supabase/tests/407_talent_intelligence_outcome_stats.test.sql",
  import.meta.url,
);
const vectors = new URL(
  "../../packages/domain/src/talent-intelligence/outcome-stats.vectors.json",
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

test("PostgreSQL and TypeScript execute exactly the same outcome stats vectors", async () => {
  const [sql, source] = await Promise.all([
    readFile(suite, "utf8"),
    readFile(vectors, "utf8"),
  ]);
  assert.deepEqual(literalOf(sql, "vectors"), JSON.parse(source));
});
