import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

type Vector = Readonly<{
  text: string;
  budget: Readonly<{
    basis: string;
    currency: string;
    min: number | null;
    max: number | null;
  }> | null;
}>;

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");
const vectors = JSON.parse(
  read("../../packages/application/test/compensation-budget-text.vectors.json"),
) as Vector[];
const pgtap = read(
  "../../supabase/tests/364_sourcing_compensation_budgets.test.sql",
);
const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;

// The TypeScript and SQL budget readers are separate implementations, so the
// database suite must assert every vector the application suite asserts.
test("the SQL budget reader asserts every shared budget text vector", () => {
  for (const { text, budget } of vectors) {
    const expected =
      budget === null
        ? "null::jsonb"
        : `${literal(JSON.stringify({ ...budget, period: "annual" }))}::jsonb`;
    assert.ok(
      pgtap.includes(
        `select is(private.sourcing_compensation_budget_from_text(${literal(text)}),${expected},`,
      ),
      `364_sourcing_compensation_budgets.test.sql lacks the vector ${text}`,
    );
  }
});
