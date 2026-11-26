import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingLearningExampleKinds,
  autonomousSourcingLearningExamplesCeiling,
  autonomousSourcingLearningExamplesDefault,
  autonomousSourcingLearningLineMaxLength,
  autonomousSourcingLearningLinesCeiling,
  autonomousSourcingLearningLinesDefault,
  autonomousSourcingLearningOriginKinds,
  autonomousSourcingLearningSources,
} from "@provena/domain";

/**
 * PRO-646. The learnings sources, line origins and example kinds, the line
 * length, the ceilings and the policy defaults are written in the domain package
 * and in the CHECKs and defaults of the learnings tables and the policy row.
 * Nothing generates one from the other, so this test reads the newest migration
 * that defines each and fails when it differs from the domain value. A new
 * source, origin or kind, or a new limit, extends both together.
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

function checkedValues(
  sql: string,
  constraint: string,
  column: string,
): readonly string[] {
  const list = new RegExp(
    `${constraint} check \\(\\s*${column} in \\(([^)]+)\\)`,
    "u",
  ).exec(sql);
  assert.ok(list, `the ${constraint} check is present`);
  return Array.from(list[1]!.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!);
}

function checkedRange(
  sql: string,
  constraint: string,
  expression: string,
): readonly number[] {
  const range = new RegExp(
    `${constraint} check \\(\\s*${expression} between (\\d+) and (\\d+)`,
    "u",
  ).exec(sql);
  assert.ok(range, `the ${constraint} range is present`);
  return [Number(range[1]), Number(range[2])];
}

const tables = "create table app.autonomous_sourcing_learning_lines";

test("a version has exactly the domain's sources, in order", async () => {
  const sql = await newestMigrationContaining(
    "create table app.autonomous_sourcing_learning_versions",
  );
  assert.deepEqual(
    checkedValues(
      sql,
      "autonomous_sourcing_learning_versions_source_check",
      "source",
    ),
    [...autonomousSourcingLearningSources],
  );
});

test("a line has exactly the domain's origins, in order", async () => {
  const sql = await newestMigrationContaining(tables);
  assert.deepEqual(
    checkedValues(
      sql,
      "autonomous_sourcing_learning_lines_origin_check",
      "origin_kind",
    ),
    [...autonomousSourcingLearningOriginKinds],
  );
});

test("an example has exactly the domain's kinds, in order", async () => {
  const sql = await newestMigrationContaining(
    "create table app.autonomous_sourcing_learning_examples",
  );
  assert.deepEqual(
    checkedValues(
      sql,
      "autonomous_sourcing_learning_examples_kind_check",
      "kind",
    ),
    [...autonomousSourcingLearningExampleKinds],
  );
});

test("a line is at most the domain's length, in the table and in the door", async () => {
  const sql = await newestMigrationContaining(tables);
  const length = autonomousSourcingLearningLineMaxLength;
  assert.deepEqual(
    checkedRange(
      sql,
      "autonomous_sourcing_learning_lines_text_check",
      String.raw`pg_catalog\.btrim\(display_text\) = display_text\s+and pg_catalog\.char_length\(display_text\)`,
    ),
    [1, length],
  );
  assert.ok(
    sql.includes(
      `pg_catalog.char_length(entry_text) not between 1 and ${length}`,
    ),
    "the edit door refuses a longer text",
  );
  assert.ok(
    sql.includes(`'lineMaxLength', ${length}`),
    "the view reports the same length",
  );
});

test("the tables and the door share the domain's ceilings", async () => {
  const sql = await newestMigrationContaining(tables);
  const lines = autonomousSourcingLearningLinesCeiling;
  const examples = autonomousSourcingLearningExamplesCeiling;
  assert.deepEqual(
    checkedRange(
      sql,
      "autonomous_sourcing_learning_versions_line_count_check",
      "line_count",
    ),
    [0, lines],
  );
  assert.deepEqual(
    checkedRange(
      sql,
      "autonomous_sourcing_learning_lines_ordinal_check",
      "ordinal",
    ),
    [0, lines - 1],
  );
  assert.deepEqual(
    checkedRange(
      sql,
      "autonomous_sourcing_learning_examples_ordinal_check",
      "ordinal",
    ),
    [0, examples - 1],
  );
  assert.ok(
    sql.includes(`if line_total > ${lines} then`),
    "the edit door refuses a list over the ceiling",
  );
  assert.ok(
    sql.includes(
      `learning_lines_max between 1 and ${lines} and learning_examples_max between 0 and ${examples}`,
    ),
    "the policy keeps both limits under the ceilings",
  );
});

test("the policy columns default to the domain's limits", async () => {
  const sql = await newestMigrationContaining(
    "add column learning_lines_max smallint",
  );
  assert.ok(
    sql.includes(
      `add column learning_lines_max smallint not null default ${autonomousSourcingLearningLinesDefault}`,
    ),
  );
  assert.ok(
    sql.includes(
      `add column learning_examples_max smallint not null default ${autonomousSourcingLearningExamplesDefault}`,
    ),
  );
  assert.ok(
    sql.includes(
      `'${autonomousSourcingLearningLinesDefault}:${autonomousSourcingLearningExamplesDefault}'`,
    ),
    "the migration checks that version 1 reads the defaults",
  );
});
