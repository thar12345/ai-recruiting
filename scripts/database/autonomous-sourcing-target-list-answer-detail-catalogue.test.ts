import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingTargetCompanyAnswerIssueLimit,
  autonomousSourcingTargetCompanyDropReasons,
  autonomousSourcingTargetCompanyInvalidReasons,
} from "@provena/contracts";

/**
 * PRO-644. The closed drop reasons, the list names and the issue limit of an
 * answer's detail are written in the contracts package and again as literals in
 * the SQL helper that validates the detail. Nothing generates one from the other,
 * so this test reads the migration and fails when a literal differs. The vectors
 * the resolver is tested with are tied to the pgTAP suite the same way: the suite
 * must hold, as literals, exactly the answers the resolver is expected to produce,
 * so the SQL validator is run on what the code makes.
 */

const migrationPromise = readFile(
  new URL(
    "../../supabase/migrations/20261121160531_autonomous_sourcing_target_list_answer_detail.sql",
    import.meta.url,
  ),
  "utf8",
);
const suitePromise = readFile(
  new URL(
    "../../supabase/tests/329_autonomous_sourcing_target_list_answer_detail.test.sql",
    import.meta.url,
  ),
  "utf8",
);

function arraysIn(sql: string): readonly (readonly string[])[] {
  return Array.from(sql.matchAll(/array\[([^\]]*)\]/gu), (match) =>
    Array.from(match[1]!.matchAll(/'([A-Za-z_]+)'/gu), (word) => word[1]!),
  );
}

test("the SQL helper names exactly the drop reasons of the contract, in both places it checks them", async () => {
  const migration = await migrationPromise;
  const expected = [...autonomousSourcingTargetCompanyDropReasons];
  const found = arraysIn(migration).filter((words) =>
    words.includes("anti_pattern_ref_unknown"),
  );
  assert.equal(found.length, 2);
  for (const words of found) assert.deepEqual([...words].sort(), expected);
  assert.match(
    migration,
    new RegExp(
      `jsonb_object_keys\\(p_detail -> 'drops'\\)\\) <> ${String(expected.length)}`,
      "u",
    ),
  );
});

test("the SQL helper accepts exactly the lists, invalid reasons and issue limit of the contract", async () => {
  const migration = await migrationPromise;
  assert.ok(
    arraysIn(migration).some(
      (words) =>
        words.length === 3 &&
        [...words].sort().join() ===
          "antiPatternExclusions,clientAffiliates,recommended",
    ),
  );
  const reasons = migration.match(/reason'\s*not in \(([^)]*)\)/u)?.[1] ?? "";
  assert.deepEqual(
    Array.from(reasons.matchAll(/'([a-z_]+)'/gu), (match) => match[1]),
    [...autonomousSourcingTargetCompanyInvalidReasons],
  );
  assert.match(
    migration,
    new RegExp(
      `jsonb_array_length\\(p_detail -> 'issues'\\) > ${String(autonomousSourcingTargetCompanyAnswerIssueLimit)}`,
      "u",
    ),
  );
});

test("the pgTAP suite runs the SQL validators on exactly the answers the resolver is expected to produce", async () => {
  const vectors = JSON.parse(
    await readFile(
      new URL(
        "../../supabase/tests/fixtures/autonomous-sourcing-target-company-answers.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as {
    vectors: { expect: { answer?: unknown; outcome: string } }[];
  };
  const expectedAnswers = vectors.vectors
    .filter((vector) => vector.expect.outcome === "resolved")
    .map((vector) => vector.expect.answer);
  assert.ok(expectedAnswers.length >= 9);
  const suite = await suitePromise;
  const inSuite = Array.from(
    suite.matchAll(/\$answer\$([\s\S]*?)\$answer\$/gu),
    (match) => JSON.parse(match[1]!) as unknown,
  );
  assert.deepEqual(inSuite, expectedAnswers);
});
