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
 */

const migrationUrl = new URL(
  "../../supabase/migrations/20260930020000_sourcing_chat_prompt_v12.sql",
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
    "prompt v12 migration must embed a $schema$-delimited schema",
  );
  return JSON.parse(match[1]!);
}

test("prompt v12's embedded checklist branch matches sourcingChecklistSpecJsonSchema", async () => {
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

test("prompt v12's embedded questions property matches sourcingChatQuestionsJsonSchema", async () => {
  const embedded = await readEmbeddedSchema();
  const envelope = embedded as {
    readonly properties: { readonly questions: unknown };
  };
  assert.deepEqual(
    JSON.parse(JSON.stringify(envelope.properties.questions)),
    JSON.parse(JSON.stringify(sourcingChatQuestionsJsonSchema)),
  );
});

// S6 (PRO-305): v12's only schema change from v11 is the checklist branch's
// own checklistRankingCriterion/checklistRulePredicate defs (the judgement
// predicate/preference) -- assumptions, reply, questions and the legacy
// branch stay byte-identical, so this compares against v11 rather than v10.
test("prompt v12's legacy branch and envelope shape are unchanged from v11", async () => {
  const v11text = await readFile(
    new URL(
      "../../supabase/migrations/20260928010000_sourcing_chat_prompt_v11.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const v11Match =
    /new_schema jsonb := \$schema\$(.*?)\$schema\$::jsonb;/s.exec(v11text);
  assert.ok(
    v11Match,
    "prompt v11 migration must embed a $schema$-delimited schema",
  );
  const v11Schema = JSON.parse(v11Match[1]!) as {
    readonly properties: {
      readonly assumptions: unknown;
      readonly questions: unknown;
      readonly reply: unknown;
      readonly spec: { readonly anyOf: readonly unknown[] };
    };
  };

  const embedded = await readEmbeddedSchema();
  const v12Schema = embedded as {
    readonly properties: {
      readonly assumptions: unknown;
      readonly questions: unknown;
      readonly reply: unknown;
      readonly spec: { readonly anyOf: readonly unknown[] };
    };
  };

  assert.deepEqual(
    v12Schema.properties.assumptions,
    v11Schema.properties.assumptions,
  );
  assert.deepEqual(v12Schema.properties.reply, v11Schema.properties.reply);
  assert.deepEqual(
    v12Schema.properties.questions,
    v11Schema.properties.questions,
  );
  assert.deepEqual(
    v12Schema.properties.spec.anyOf[0],
    v11Schema.properties.spec.anyOf[0],
  );
  assert.deepEqual(v12Schema.properties.spec.anyOf[2], { type: "null" });
});
