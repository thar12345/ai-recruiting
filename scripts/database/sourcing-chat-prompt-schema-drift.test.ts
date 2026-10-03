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
 */

const migrationUrl = new URL(
  "../../supabase/migrations/20261003010000_sourcing_chat_prompt_v15.sql",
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
    "prompt v15 migration must embed a $schema$-delimited schema",
  );
  return JSON.parse(match[1]!);
}

test("prompt v15's embedded checklist branch matches sourcingChecklistSpecJsonSchema", async () => {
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

test("prompt v15's embedded questions property matches sourcingChatQuestionsJsonSchema", async () => {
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

// T1 (PRO-308): v15's only schema change from v14 is inside the checklist
// branch and its hoisted definitions -- assumptions, reply, questions and the
// legacy branch stay byte-identical, so this compares against v14.
test("prompt v15's legacy branch and envelope shape are unchanged from v14", async () => {
  const v14Match =
    /new_schema constant jsonb := \$schema\$(.*?)\$schema\$::jsonb;/s.exec(
      await readMigration("20261001020000_sourcing_chat_prompt_v14.sql"),
    );
  assert.ok(
    v14Match,
    "prompt v14 migration must embed a $schema$-delimited schema",
  );
  const v14Schema = JSON.parse(v14Match[1]!) as EnvelopeSchema;
  const v15Schema = (await readEmbeddedSchema()) as EnvelopeSchema;

  assert.deepEqual(
    v15Schema.properties.assumptions,
    v14Schema.properties.assumptions,
  );
  assert.deepEqual(v15Schema.properties.reply, v14Schema.properties.reply);
  assert.deepEqual(
    v15Schema.properties.questions,
    v14Schema.properties.questions,
  );
  assert.deepEqual(
    v15Schema.properties.spec.anyOf[0],
    v14Schema.properties.spec.anyOf[0],
  );
  assert.deepEqual(v15Schema.properties.spec.anyOf[2], { type: "null" });
});

// Canary attempt 3 (2026-09-29): a checklist with an empty search pool passed
// strict mode and failed zod. The stored schema holds the model to a non-empty
// pool and to null rather than `[]` wherever a nullable array is used.
test("prompt v15's checklist branch requires a non-empty pool and non-empty nullable arrays", async () => {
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

// v15 is schema-only: its template is v14's byte for byte. T7 supplies the
// teaching template as v16.
test("prompt v15's template is identical to v14's", async () => {
  const templatePattern = /\$prompt\$(.*?)\$prompt\$;/s;
  const v14 = templatePattern.exec(
    await readMigration("20261001020000_sourcing_chat_prompt_v14.sql"),
  );
  const v15 = templatePattern.exec(
    await readMigration("20261003010000_sourcing_chat_prompt_v15.sql"),
  );
  assert.ok(v14 && v15);
  assert.equal(v15[1], v14[1]);
});

// 2026-09-29 live finding: OpenAI strict Structured Outputs rejects a nullable
// array written as `type: ["array", "null"]` inside the recursive rule
// definition (`400 invalid_json_schema`). The stored schema must never carry
// that form anywhere in the checklist branch or its hoisted definitions.
test("prompt v15's embedded schema writes no nullable array as a type array", async () => {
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
