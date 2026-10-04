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
 */

const migrationUrl = new URL(
  "../../supabase/migrations/20261005020000_sourcing_chat_prompt_v17.sql",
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
    "prompt v17 migration must embed a $schema$-delimited schema",
  );
  return JSON.parse(match[1]!);
}

test("prompt v17's embedded checklist branch matches sourcingChecklistSpecJsonSchema", async () => {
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

test("prompt v17's embedded questions property matches sourcingChatQuestionsJsonSchema", async () => {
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

// T7 (PRO-314): v16 changes the template only, so its embedded schema is v15's
// string, byte for byte.
test("prompt v16's embedded schema is v15's, byte for byte", async () => {
  const schemaPattern =
    /new_schema constant jsonb := \$schema\$(.*?)\$schema\$::jsonb;/s;
  const v15 = schemaPattern.exec(
    await readMigration("20261003010000_sourcing_chat_prompt_v15.sql"),
  );
  const v16 = schemaPattern.exec(
    await readMigration("20261004050000_sourcing_chat_prompt_v16.sql"),
  );
  assert.ok(v15 && v16);
  assert.equal(v16[1], v15[1]);
});

// M1 (PRO-316): v17 is schema-only. Its template is v16's, and its schema is
// v16's with `raisedWithinMonths` appended to the definition predicate's
// `properties` and `required`, and nothing else.
test("prompt v17's template is identical to v16's", async () => {
  const templates = /\$prompt\$(.*?)\$prompt\$;/s;
  const v16 = templates.exec(
    await readMigration("20261004050000_sourcing_chat_prompt_v16.sql"),
  );
  const v17 = templates.exec(
    await readMigration("20261005020000_sourcing_chat_prompt_v17.sql"),
  );
  assert.ok(v16 && v17);
  assert.equal(v17[1], v16[1]);
});

test("prompt v17's schema is v16's plus raisedWithinMonths, byte for byte", async () => {
  const schemaPattern =
    /new_schema constant jsonb := \$schema\$(.*?)\$schema\$::jsonb;/s;
  const v16 = schemaPattern.exec(
    await readMigration("20261004050000_sourcing_chat_prompt_v16.sql"),
  );
  const v17 = schemaPattern.exec(
    await readMigration("20261005020000_sourcing_chat_prompt_v17.sql"),
  );
  assert.ok(v16 && v17);
  const insertions: readonly (readonly [string, string])[] = [
    [
      '"maxHeadcount":{"type":["integer","null"]}},"required":["notAcquired"',
      '"maxHeadcount":{"type":["integer","null"]},"raisedWithinMonths":{"type":["integer","null"]}},"required":["notAcquired"',
    ],
    [
      '"minHeadcount","maxHeadcount"],"type":"object"}}',
      '"minHeadcount","maxHeadcount","raisedWithinMonths"],"type":"object"}}',
    ],
  ];
  let expected = v16[1]!;
  for (const [find, replacement] of insertions) {
    assert.equal(
      expected.split(find).length - 1,
      1,
      `v16's schema must hold ${find} exactly once`,
    );
    expected = expected.replace(find, () => replacement);
  }
  assert.equal(v17[1], expected);
});

// Canary attempt 3 (2026-09-29): a checklist with an empty search pool passed
// strict mode and failed zod. The stored schema holds the model to a non-empty
// pool and to null rather than `[]` wherever a nullable array is used.
test("prompt v17's checklist branch requires a non-empty pool and non-empty nullable arrays", async () => {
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

// v15 is schema-only; v16 is the teaching template. Five v15 paragraphs change,
// one paragraph is new, and the rest are untouched.
const templatePattern = /\$prompt\$(.*?)\$prompt\$;/s;

async function readParagraphs(name: string): Promise<readonly string[]> {
  const match = templatePattern.exec(await readMigration(name));
  assert.ok(match, `${name} must embed a $prompt$-delimited template`);
  return match[1]!.split("\n\n");
}

const changedV15Paragraphs = [2, 4, 5, 13, 16];
const genderPattern = /gender|\bmale\b|female/iu;

test("prompt v16's template has one more paragraph than v15's", async () => {
  const v15 = await readParagraphs(
    "20261003010000_sourcing_chat_prompt_v15.sql",
  );
  const v16 = await readParagraphs(
    "20261004050000_sourcing_chat_prompt_v16.sql",
  );
  assert.equal(v15.length, 19);
  assert.equal(v16.length, 20);
});

test("prompt v16's template keeps every v15 paragraph the plan leaves alone", async () => {
  const v15 = await readParagraphs(
    "20261003010000_sourcing_chat_prompt_v15.sql",
  );
  const v16 = await readParagraphs(
    "20261004050000_sourcing_chat_prompt_v16.sql",
  );
  v15.forEach((paragraph, index) => {
    const survives = v16.includes(paragraph);
    assert.equal(
      survives,
      !changedV15Paragraphs.includes(index),
      `v15 paragraph ${index} ${survives ? "survives" : "is gone"} in v16`,
    );
  });
});

test("prompt v16 teaches inferred gender in exactly one removable paragraph", async () => {
  const v15 = await readParagraphs(
    "20261003010000_sourcing_chat_prompt_v15.sql",
  );
  const v16 = await readParagraphs(
    "20261004050000_sourcing_chat_prompt_v16.sql",
  );
  assert.deepEqual(
    v15.filter((paragraph) => genderPattern.test(paragraph)),
    [],
  );
  const matching = v16
    .map((paragraph, index) => ({ index, paragraph }))
    .filter(({ paragraph }) => genderPattern.test(paragraph));
  assert.equal(matching.length, 1);
  assert.equal(matching[0]!.index, 5);
  assert.ok(matching[0]!.paragraph.startsWith("Inferred gender."));
  const without = v16.filter((_, index) => index !== 5).join("\n\n");
  assert.equal(genderPattern.test(without), false);
});

test("prompt v16 teaches the new contracts and drops the old wording", async () => {
  const template = (
    await readParagraphs("20261004050000_sourcing_chat_prompt_v16.sql")
  ).join("\n\n");
  for (const required of [
    "estimated_age",
    "years_since_graduation",
    "fundingStages",
    "minHeadcount",
    "minMonths",
    '"Under 30"',
    "or none recorded",
  ]) {
    assert.ok(template.includes(required), `v16 must contain ${required}`);
  }
  for (const forbidden of [
    "company headcount, current_company_tenure_years",
    "roughly three units",
  ]) {
    assert.ok(
      !template.includes(forbidden),
      `v16 must not contain ${forbidden}`,
    );
  }
});

// 2026-09-29 live finding: OpenAI strict Structured Outputs rejects a nullable
// array written as `type: ["array", "null"]` inside the recursive rule
// definition (`400 invalid_json_schema`). The stored schema must never carry
// that form anywhere in the checklist branch or its hoisted definitions.
test("prompt v17's embedded schema writes no nullable array as a type array", async () => {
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
