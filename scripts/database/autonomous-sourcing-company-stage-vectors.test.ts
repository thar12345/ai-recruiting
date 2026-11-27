import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * PRO-672. PostgreSQL and TypeScript read the same company stage rule. The pgTAP suite
 * carries the vector file as a literal because SQL cannot read a file, so this test fails
 * when the literal differs from the domain package's JSON, which its own test runs
 * through the TypeScript rule.
 */
const suite = new URL(
  "../../supabase/tests/357_autonomous_sourcing_company_stage.test.sql",
  import.meta.url,
);
const vectors = new URL(
  "../../packages/domain/src/autonomous-sourcing/company-stage.vectors.json",
  import.meta.url,
);

test("PostgreSQL and TypeScript execute exactly the same company stage vectors", async () => {
  const [sql, source] = await Promise.all([
    readFile(suite, "utf8"),
    readFile(vectors, "utf8"),
  ]);
  const block = /\$stage_vectors\$\n([\s\S]*?)\n\$stage_vectors\$/u.exec(
    sql,
  )?.[1];
  assert.ok(block, "the SQL executor must carry the stage_vectors literal");
  assert.deepEqual(JSON.parse(block), JSON.parse(source));
});

test("the SQL executor counts the verdict vectors it announces", async () => {
  const [sql, source] = await Promise.all([
    readFile(suite, "utf8"),
    readFile(vectors, "utf8"),
  ]);
  const verdicts = (JSON.parse(source) as { verdicts: readonly unknown[] })
    .verdicts.length;
  assert.match(
    sql,
    new RegExp(`'there are ${verdicts} shared verdict vectors'`, "u"),
  );
});
