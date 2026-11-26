import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * PRO-650. PostgreSQL and TypeScript read the same disagreements and plan the same
 * suggestions. The pgTAP suite carries the vector file as a literal because SQL cannot
 * read a file, so this test fails when the literal differs from the domain package's
 * JSON, which its own test runs through the TypeScript rule.
 */
const suite = new URL(
  "../../supabase/tests/338_autonomous_sourcing_role_brain_suggestions.test.sql",
  import.meta.url,
);
const vectors = new URL(
  "../../packages/domain/src/autonomous-sourcing/role-brain-suggestions.vectors.json",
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

test("PostgreSQL and TypeScript execute exactly the same Role Brain suggestion vectors", async () => {
  const [sql, source] = await Promise.all([
    readFile(suite, "utf8"),
    readFile(vectors, "utf8"),
  ]);
  assert.deepEqual(literalOf(sql, "sg_vectors"), JSON.parse(source));
});
