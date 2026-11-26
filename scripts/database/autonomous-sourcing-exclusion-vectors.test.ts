import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * PRO-641. PostgreSQL and TypeScript read the same names, websites and company
 * pairs. The pgTAP suite carries the vectors as a literal because SQL cannot read
 * a file, so this test fails when that literal differs from the domain package's
 * JSON, which its own test runs through the TypeScript rule.
 */
test("PostgreSQL and TypeScript execute exactly the same exclusion vectors", async () => {
  const [sql, source] = await Promise.all([
    readFile(
      new URL(
        "../../supabase/tests/324_autonomous_sourcing_exclusions.test.sql",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../../packages/domain/src/autonomous-sourcing/exclusion-match.vectors.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ]);
  const vectorBlock = /\$vectors\$\n([\s\S]*?)\n\$vectors\$/u.exec(sql)?.[1];
  assert.ok(
    vectorBlock,
    "the SQL executor must carry the canonical shared vectors",
  );
  assert.deepEqual(JSON.parse(vectorBlock), JSON.parse(source));
});
