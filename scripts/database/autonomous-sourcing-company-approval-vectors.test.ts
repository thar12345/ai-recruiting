import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * PRO-648. PostgreSQL and TypeScript read the same drop rule, the same order and the
 * same reject clusters. The pgTAP suite carries each vector file as a literal because
 * SQL cannot read a file, so this test fails when a literal differs from the domain
 * package's JSON, which its own test runs through the TypeScript rule.
 */
const suite = new URL(
  "../../supabase/tests/335_autonomous_sourcing_approval_learning.test.sql",
  import.meta.url,
);
const vectors = (name: string) =>
  new URL(
    `../../packages/domain/src/autonomous-sourcing/${name}`,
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

test("PostgreSQL and TypeScript execute exactly the same company approval vectors", async () => {
  const [sql, source] = await Promise.all([
    readFile(suite, "utf8"),
    readFile(vectors("company-approval.vectors.json"), "utf8"),
  ]);
  assert.deepEqual(literalOf(sql, "approval_vectors"), JSON.parse(source));
});

test("PostgreSQL and TypeScript execute exactly the same reject cluster vectors", async () => {
  const [sql, source] = await Promise.all([
    readFile(suite, "utf8"),
    readFile(vectors("reason-clusters.vectors.json"), "utf8"),
  ]);
  assert.deepEqual(literalOf(sql, "cluster_vectors"), JSON.parse(source));
});
