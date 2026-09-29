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
 * S7 (PRO-306) repoints this to prompt v13, whose only schema change from
 * v12 is the checklist branch's nullable array properties (`values`,
 * `companyIds`), rewritten from `type: ["array", "null"]` to
 * `anyOf: [array, null]` after OpenAI strict Structured Outputs answered the
 * v9-v12 form with `400 invalid_json_schema` (live canary attempt,
 * 2026-09-29).
 */

const migrationUrl = new URL(
  "../../supabase/migrations/20261001010000_sourcing_chat_prompt_v13.sql",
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
    "prompt v13 migration must embed a $schema$-delimited schema",
  );
  return JSON.parse(match[1]!);
}

test("prompt v13's embedded checklist branch matches sourcingChecklistSpecJsonSchema", async () => {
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

test("prompt v13's embedded questions property matches sourcingChatQuestionsJsonSchema", async () => {
  const embedded = await readEmbeddedSchema();
  const envelope = embedded as {
    readonly properties: { readonly questions: unknown };
  };
  assert.deepEqual(
    JSON.parse(JSON.stringify(envelope.properties.questions)),
    JSON.parse(JSON.stringify(sourcingChatQuestionsJsonSchema)),
  );
});

// S7 (PRO-306): v13's only schema change from v12 is the checklist branch's
// nullable array properties -- assumptions, reply, questions and the legacy
// branch stay byte-identical, so this compares against v12.
test("prompt v13's legacy branch and envelope shape are unchanged from v12", async () => {
  const v12text = await readFile(
    new URL(
      "../../supabase/migrations/20260930020000_sourcing_chat_prompt_v12.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const v12Match =
    /new_schema constant jsonb := \$schema\$(.*?)\$schema\$::jsonb;/s.exec(
      v12text,
    );
  assert.ok(
    v12Match,
    "prompt v12 migration must embed a $schema$-delimited schema",
  );
  const v12Schema = JSON.parse(v12Match[1]!) as {
    readonly properties: {
      readonly assumptions: unknown;
      readonly questions: unknown;
      readonly reply: unknown;
      readonly spec: { readonly anyOf: readonly unknown[] };
    };
  };

  const embedded = await readEmbeddedSchema();
  const v13Schema = embedded as {
    readonly properties: {
      readonly assumptions: unknown;
      readonly questions: unknown;
      readonly reply: unknown;
      readonly spec: { readonly anyOf: readonly unknown[] };
    };
  };

  assert.deepEqual(
    v13Schema.properties.assumptions,
    v12Schema.properties.assumptions,
  );
  assert.deepEqual(v13Schema.properties.reply, v12Schema.properties.reply);
  assert.deepEqual(
    v13Schema.properties.questions,
    v12Schema.properties.questions,
  );
  assert.deepEqual(
    v13Schema.properties.spec.anyOf[0],
    v12Schema.properties.spec.anyOf[0],
  );
  assert.deepEqual(v13Schema.properties.spec.anyOf[2], { type: "null" });
});

// 2026-09-29 live finding: OpenAI strict Structured Outputs rejects a nullable
// array written as `type: ["array", "null"]` inside the recursive rule
// definition (`400 invalid_json_schema`). The stored schema must never carry
// that form anywhere in the checklist branch or its hoisted definitions.
test("prompt v13's embedded schema writes no nullable array as a type array", async () => {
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
