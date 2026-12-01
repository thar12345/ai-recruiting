import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * PRO-783. PostgreSQL and TypeScript read the same Role persona vectors. The pgTAP suite carries the
 * vector file as a literal because SQL cannot read a file, so this test fails when the literal differs
 * from the domain package's JSON, which its own test runs through the TypeScript rules. The SQL spec
 * check accepts every vector the domain accepts and refuses the structural and range refusals; the
 * suite counts the vectors it runs.
 */
const suite = new URL(
  "../../supabase/tests/363_autonomous_sourcing_role_personas.test.sql",
  import.meta.url,
);
const vectors = new URL(
  "../../packages/domain/src/autonomous-sourcing/role-persona.vectors.json",
  import.meta.url,
);

interface Vector {
  readonly expected: Readonly<{
    outcome: string;
    path?: string;
    reason?: string;
  }>;
}
type Vectors = Readonly<{
  personas: readonly Vector[];
  screens: readonly Vector[];
  shapes: readonly Vector[];
}>;

/** The refusals of the domain the SQL spec check also makes. */
const enforcedReasons: ReadonlySet<string> = new Set([
  "unknown_field",
  "shape_invalid",
  "titles_count",
  "current_employers_count",
  "past_employers_count",
  "employer_duplicate",
  "locations_count",
  "experience_years_invalid",
  "min_tenure_invalid",
]);

test("PostgreSQL and TypeScript execute exactly the same Role persona vectors", async () => {
  const [sql, source] = await Promise.all([
    readFile(suite, "utf8"),
    readFile(vectors, "utf8"),
  ]);
  const block =
    /\$role_persona_vectors\$\n([\s\S]*?)\n\$role_persona_vectors\$/u.exec(
      sql,
    )?.[1];
  assert.ok(
    block,
    "the SQL executor must carry the role_persona_vectors literal",
  );
  assert.deepEqual(JSON.parse(block), JSON.parse(source));
});

test("the SQL executor counts the vectors it runs", async () => {
  const [sql, source] = await Promise.all([
    readFile(suite, "utf8"),
    readFile(vectors, "utf8"),
  ]);
  const { personas, screens, shapes } = JSON.parse(source) as Vectors;
  const run = [...personas, ...screens, ...shapes];
  const accepted = run.filter(
    (vector) => vector.expected.outcome === "accepted",
  ).length;
  const enforced = run.filter(
    (vector) =>
      vector.expected.outcome === "refused" &&
      vector.expected.path?.startsWith("spec") === true &&
      enforcedReasons.has(vector.expected.reason ?? ""),
  ).length;
  assert.match(
    sql,
    new RegExp(
      `'there are ${String(run.length)} shared role persona vectors'`,
      "u",
    ),
  );
  assert.match(
    sql,
    new RegExp(
      `'the vectors hold ${String(accepted)} personas the domain accepts'`,
      "u",
    ),
  );
  assert.match(
    sql,
    new RegExp(
      `'the vectors hold ${String(enforced)} refusals of the structure and the ranges'`,
      "u",
    ),
  );
  assert.ok(enforced > 0 && accepted > 0, "the executor is not vacuous");
});
