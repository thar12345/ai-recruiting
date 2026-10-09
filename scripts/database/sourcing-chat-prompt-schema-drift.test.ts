import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  sourcingChatQuestionsJsonSchema,
  sourcingChecklistSpecJsonSchema,
} from "@provena/contracts";

/**
 * S3 (PRO-302). Prompt v9's own embedded checklist branch was hand-pasted
 * into the migration with no check that it matched the contracts package's
 * own JSON Schema; this test closes that gap for v10 onward. The migration
 * hoists the checklist shape's own `$defs` to the envelope's top-level
 * `$defs` (required for OpenAI Structured Outputs' `$ref` resolution, which
 * is always relative to the whole schema document, never to a nested
 * subschema) and keeps the remaining `additionalProperties`/`properties`/
 * `required`/`type` keys as the `spec` field's checklist `anyOf` branch. This
 * test undoes exactly that split and asserts the reunited object is
 * byte-identical (by deep structural equality) to `sourcingChecklistSpecJsonSchema`,
 * so the two can never silently drift again.
 *
 * S4 (PRO-304) adds the same proof for prompt v11's new `questions` property
 * against `sourcingChatQuestionsJsonSchema`, and moves the "unchanged from
 * the previous prompt" comparison to v10: assumptions/reply/the legacy
 * branch are still byte-identical, and `questions` plus the checklist
 * branch's own `origin` requirement are the only new envelope surface.
 *
 * S6 (PRO-305) repoints this to prompt v12, whose only schema change from
 * v11 is the checklist branch's own `checklistRankingCriterion` and
 * `checklistRulePredicate` defs (the judgement predicate/preference) --
 * `assumptions`, `reply`, `questions` and the legacy branch stay
 * byte-identical.
 *
 * S7 (PRO-306) repoints this to prompt v14, whose only schema change from
 * v12 is the checklist branch's nullable array properties (`values`,
 * `companyIds`), rewritten from `type: ["array", "null"]` to
 * `anyOf: [array, null]` after OpenAI strict Structured Outputs answered the
 * v9-v12 form with `400 invalid_json_schema` (live canary attempt,
 * 2026-09-29).
 *
 * S7 (PRO-306) repoints this to prompt v14, whose only schema change from
 * v13 is `minItems: 1` on the checklist pool `filters` array and on every
 * nullable array's array branch (canary attempt 3: an empty pool passed strict
 * mode and failed zod), and whose template is v13's plus one sentence.
 *
 * T1 (PRO-308) repoints this to prompt v15, a schema-only prompt whose
 * template is v14's byte for byte and whose only schema change is the
 * checklist branch's new predicate kinds and nullable keys (`minMonths`,
 * `value`, and the definition's `fundingStages`/`minHeadcount`/`maxHeadcount`).
 * The teaching template is v16's, so the template test below asserts identity
 * with v14 rather than a sentence of difference.
 *
 * T7 (PRO-314) repoints this to prompt v16, the teaching template: its schema
 * is v15's byte for byte, and its template differs from v15's in five
 * paragraphs plus one new paragraph that holds all of the inferred-gender
 * teaching, so a later version can drop that paragraph and change nothing
 * else.
 *
 * M1 (PRO-316) repoints this to prompt v17, a schema-only prompt whose
 * template is v16's byte for byte and whose only schema change is the
 * definition predicate's `raisedWithinMonths`. The teaching template is v18's.
 *
 * M4 (PRO-319) repoints this to prompt v18, the teaching template for
 * `raisedWithinMonths`: its schema is v17's byte for byte, and its template
 * differs from v17's (which is v16's) in four paragraphs and adds none.
 *
 * M7 (PRO-322) repoints this to prompt v19: its schema is v18's byte for
 * byte, and its template differs from v18's in one paragraph, the `web_search`
 * one, and adds none.
 */

const migrationUrl = new URL(
  "../../supabase/migrations/20261007000000_sourcing_chat_prompt_v19.sql",
  import.meta.url,
);

async function readEmbeddedSchema(): Promise<unknown> {
  const text = await readFile(migrationUrl, "utf8");
  const match =
    /new_schema constant jsonb := \$schema\$(.*?)\$schema\$::jsonb;/s.exec(
      text,
    );
  assert.ok(
    match,
    "prompt v19 migration must embed a $schema$-delimited schema",
  );
  return JSON.parse(match[1]!);
}

test("prompt v19's embedded checklist branch matches sourcingChecklistSpecJsonSchema", async () => {
  const embedded = await readEmbeddedSchema();
  assert.ok(embedded !== null && typeof embedded === "object");
  const envelope = embedded as {
    readonly $defs: unknown;
    readonly properties: {
      readonly spec: { readonly anyOf: readonly unknown[] };
    };
  };
  const checklistBranch = envelope.properties.spec.anyOf[1] as Record<
    string,
    unknown
  >;
  assert.ok(
    checklistBranch !== null && typeof checklistBranch === "object",
    "spec.anyOf[1] must be the checklist branch",
  );
  const reunited = { ...checklistBranch, $defs: envelope.$defs };
  assert.deepEqual(
    JSON.parse(JSON.stringify(reunited)),
    JSON.parse(JSON.stringify(sourcingChecklistSpecJsonSchema)),
  );
});

test("prompt v19's embedded questions property matches sourcingChatQuestionsJsonSchema", async () => {
  const embedded = await readEmbeddedSchema();
  const envelope = embedded as {
    readonly properties: { readonly questions: unknown };
  };
  assert.deepEqual(
    JSON.parse(JSON.stringify(envelope.properties.questions)),
    JSON.parse(JSON.stringify(sourcingChatQuestionsJsonSchema)),
  );
});

type EnvelopeSchema = {
  readonly properties: {
    readonly assumptions: unknown;
    readonly questions: unknown;
    readonly reply: unknown;
    readonly spec: { readonly anyOf: readonly unknown[] };
  };
};

async function readMigration(name: string): Promise<string> {
  return readFile(
    new URL(`../../supabase/migrations/${name}`, import.meta.url),
    "utf8",
  );
}

// Canary attempt 3 (2026-09-29): a checklist with an empty search pool passed
// strict mode and failed zod. The stored schema holds the model to a non-empty
// pool and to null rather than `[]` wherever a nullable array is used.
test("prompt v19's checklist branch requires a non-empty pool and non-empty nullable arrays", async () => {
  const embedded = (await readEmbeddedSchema()) as EnvelopeSchema & {
    readonly $defs: unknown;
  };
  const branch = embedded.properties.spec.anyOf[1] as {
    readonly properties: { readonly filters: { readonly minItems?: number } };
  };
  assert.equal(branch.properties.filters.minItems, 1);

  const offenders: string[] = [];
  let nullableArrays = 0;
  const walk = (node: unknown, path: string): void => {
    if (Array.isArray(node)) {
      node.forEach((entry, index) => walk(entry, `${path}[${index}]`));
      return;
    }
    if (node === null || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    if (
      Array.isArray(record.anyOf) &&
      record.anyOf.some(
        (entry) => (entry as { type?: unknown } | null)?.type === "null",
      )
    ) {
      for (const entry of record.anyOf as readonly {
        minItems?: unknown;
        type?: unknown;
      }[]) {
        if (entry.type === "array") {
          nullableArrays += 1;
          if (entry.minItems !== 1) offenders.push(path);
        }
      }
    }
    for (const [key, value] of Object.entries(record)) {
      walk(value, `${path}.${key}`);
    }
  };
  walk(embedded.$defs, "$defs");
  walk(branch, "spec.anyOf[1]");
  assert.deepEqual(offenders, []);
  assert.ok(nullableArrays >= 6, "the walk must reach the nullable arrays");
});

const templatePattern = /\$prompt\$(.*?)\$prompt\$;/s;
const schemaPattern =
  /new_schema constant jsonb := \$schema\$(.*?)\$schema\$::jsonb;/s;

async function readParagraphs(name: string): Promise<readonly string[]> {
  const match = templatePattern.exec(await readMigration(name));
  assert.ok(match, `${name} must embed a $prompt$-delimited template`);
  return match[1]!.split("\n\n");
}

const v18File = "20261005030000_sourcing_chat_prompt_v18.sql";
const v19File = "20261007000000_sourcing_chat_prompt_v19.sql";

// M7 (PRO-322): v19 changes the template only, so its embedded schema is v18's
// string, byte for byte.
test("prompt v19's embedded schema is v18's, byte for byte", async () => {
  const v18 = schemaPattern.exec(await readMigration(v18File));
  const v19 = schemaPattern.exec(await readMigration(v19File));
  assert.ok(v18 && v19);
  assert.equal(v19[1], v18[1]);
});

test("prompt v19's template has v18's paragraph count", async () => {
  const v18 = await readParagraphs(v18File);
  const v19 = await readParagraphs(v19File);
  assert.equal(v18.length, 20);
  assert.equal(v19.length, 20);
});

// The web_search paragraph changes in place; every other paragraph is
// byte-identical.
const changedV18Paragraphs = [13];

test("prompt v19 changes exactly one v18 paragraph, in place", async () => {
  const v18 = await readParagraphs(v18File);
  const v19 = await readParagraphs(v19File);
  v18.forEach((paragraph, index) => {
    const unchanged = v19[index] === paragraph;
    assert.equal(
      unchanged,
      !changedV18Paragraphs.includes(index),
      `paragraph ${index} ${unchanged ? "is unchanged" : "changed"} in v19`,
    );
  });
});

const genderPattern = /gender|\bmale\b|female/iu;

test("prompt v19 keeps inferred gender in exactly one removable paragraph", async () => {
  const v19 = await readParagraphs(v19File);
  const matching = v19
    .map((paragraph, index) => ({ index, paragraph }))
    .filter(({ paragraph }) => genderPattern.test(paragraph));
  assert.equal(matching.length, 1);
  assert.equal(matching[0]!.index, 5);
  assert.ok(matching[0]!.paragraph.startsWith("Inferred gender."));
  const without = v19.filter((_, index) => index !== 5).join("\n\n");
  assert.equal(genderPattern.test(without), false);
});

test("prompt v19 keeps web search for public facts and off the message's own wording", async () => {
  const paragraphs = await readParagraphs(v19File);
  const search = paragraphs[13]!;
  for (const required of [
    "When a `web_search` tool is offered",
    "an accelerator batch or cohort",
    "a funding round or a layoff reported in the news",
    "Never search the web to decode the message itself",
    "never for what a word in the message means",
    "You may search at most twice in one turn.",
  ]) {
    assert.ok(
      search.includes(required),
      `v19's search paragraph needs ${required}`,
    );
  }
  const template = paragraphs.join("\n\n");
  for (const required of [
    "raisedWithinMonths",
    '["ipo"]',
    '"Within 6 months"',
    "can lag an announcement by about a month",
    "three months outside",
    "reads as not known, never as failed",
    "must leave raisedWithinMonths null",
    "estimated_age",
    "years_since_graduation",
    "fundingStages",
    "minHeadcount",
    "minMonths",
    '"Under 30"',
    "or none recorded",
  ]) {
    assert.ok(template.includes(required), `v19 must contain ${required}`);
  }
  // The corpus sentence's own misspelling is never the template's example, so
  // the corpus case tests the rule and not recall of the example.
  for (const forbidden of [
    "serias",
    '"recently funded", "top fintechs"',
    "the last three are null",
    "company headcount, current_company_tenure_years",
    "roughly three units",
  ]) {
    assert.ok(
      !template.includes(forbidden),
      `v19 must not contain ${forbidden}`,
    );
  }
});

// 2026-09-29 live finding: OpenAI strict Structured Outputs rejects a nullable
// array written as `type: ["array", "null"]` inside the recursive rule
// definition (`400 invalid_json_schema`). The stored schema must never carry
// that form anywhere in the checklist branch or its hoisted definitions.
test("prompt v19's embedded schema writes no nullable array as a type array", async () => {
  const embedded = await readEmbeddedSchema();
  const offenders: string[] = [];
  const walk = (node: unknown, path: string): void => {
    if (Array.isArray(node)) {
      node.forEach((entry, index) => walk(entry, `${path}[${index}]`));
      return;
    }
    if (node === null || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    if (Array.isArray(record.type) && record.type.includes("array")) {
      offenders.push(path);
    }
    for (const [key, value] of Object.entries(record)) {
      walk(value, `${path}.${key}`);
    }
  };
  const envelope = embedded as {
    readonly $defs: unknown;
    readonly properties: {
      readonly spec: { readonly anyOf: readonly unknown[] };
    };
  };
  walk(envelope.$defs, "$defs");
  walk(envelope.properties.spec.anyOf[1], "spec.anyOf[1]");
  assert.deepEqual(offenders, []);
});
