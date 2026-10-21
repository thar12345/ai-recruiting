import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  sourcingChecklistSpecJsonSchema,
  sourcingStrategyAnalysisOutputJsonSchema,
  sourcingStrategyAnalysisOutputSchema,
} from "@provena/contracts";

/** The stored provider schema, the contract and the checklist spec schema it
 * reuses must stay one description of an analysis. */
const migrationUrl = new URL(
  "../../supabase/migrations/20261021003753_sourcing_strategy_analysis_prompt_v1.sql",
  import.meta.url,
);

async function readMigration(): Promise<string> {
  return readFile(migrationUrl, "utf8");
}

async function readEmbeddedSchema(): Promise<Record<string, unknown>> {
  const match =
    /new_schema constant jsonb := \$schema\$(.*?)\$schema\$::jsonb;/s.exec(
      await readMigration(),
    );
  assert.ok(match, "the migration must embed a $schema$-delimited schema");
  return JSON.parse(match[1]!) as Record<string, unknown>;
}

async function readEmbeddedPrompt(): Promise<string> {
  const match = /new_prompt constant text := \$prompt\$(.*?)\$prompt\$;/s.exec(
    await readMigration(),
  );
  assert.ok(match, "the migration must embed a $prompt$-delimited template");
  return match[1]!;
}

test("the embedded schema equals the contract's strict JSON schema", async () => {
  assert.deepEqual(
    await readEmbeddedSchema(),
    JSON.parse(JSON.stringify(sourcingStrategyAnalysisOutputJsonSchema)),
  );
});

test("the embedded definitions are the checklist spec's own, not copies that can drift", async () => {
  const embedded = (await readEmbeddedSchema()).$defs as Record<
    string,
    unknown
  >;
  const checklist = JSON.parse(
    JSON.stringify(sourcingChecklistSpecJsonSchema.$defs),
  ) as Record<string, unknown>;
  assert.deepEqual(Object.keys(embedded).sort(), [
    "checklistDefinition",
    "checklistRankingCriterion",
    "checklistRequirement",
    "checklistRule",
    "checklistRuleGroup",
    "checklistRulePredicate",
  ]);
  for (const [name, definition] of Object.entries(embedded)) {
    assert.deepEqual(definition, checklist[name], name);
  }
});

test("the embedded schema writes no nullable array as a type array", async () => {
  const text = JSON.stringify(await readEmbeddedSchema());
  assert.doesNotMatch(text, /"type":\["array","null"\]/u);
});

test("the stored schema hash and template hash are verified by the migration itself", async () => {
  const text = await readMigration();
  assert.match(
    text,
    /extensions\.digest\(\s*pg_catalog\.convert_to\(new_schema::text/u,
  );
  assert.match(
    text,
    /extensions\.digest\(\s*pg_catalog\.convert_to\(new_prompt/u,
  );
  assert.match(text, /prompt_row\.capability = 'sourcing_strategy_analysis'/u);
  assert.match(text, /'c8000000-0000-4000-8000-000000000001'::uuid/u);
  assert.match(text, /reasoning_effort = 'medium'/u);
  assert.equal(
    createHash("sha256")
      .update(await readEmbeddedPrompt())
      .digest("hex").length,
    64,
  );
});

test("the template refers to the type-of-job rule instead of repeating an example", async () => {
  const prompt = await readEmbeddedPrompt();
  assert.match(prompt, /job-fit judgement requirement/u);
  assert.match(prompt, /exactly one job-fit judgement requirement/u);
  assert.doesNotMatch(prompt, /growth/iu);
  assert.doesNotMatch(prompt, /go-to-market|GTM/u);
});

test("the template names every suggestion kind and every tool it may call", async () => {
  const prompt = await readEmbeddedPrompt();
  for (const kind of [
    "add_requirement",
    "remove_requirement",
    "change_pool_filter",
    "add_preference",
    "remove_preference",
  ]) {
    assert.match(prompt, new RegExp(`- ${kind}:`, "u"), kind);
  }
  for (const tool of ["resolve", "explore_values", "estimate_checklist"]) {
    assert.match(prompt, new RegExp(`- ${tool}:`, "u"), tool);
  }
  assert.doesNotMatch(prompt, /preview_people|find_companies|web_search/u);
});

test("a typical analysis parses against the contract the schema describes", () => {
  assert.equal(
    sourcingStrategyAnalysisOutputSchema.safeParse({
      suggestions: [],
      summary: "The search is about right.",
      verdict: "about_right",
    }).success,
    true,
  );
});
