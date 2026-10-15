import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { submissionNoteHeadingLabels } from "../../packages/domain/src/index.ts";

const migration = readFileSync(
  new URL(
    "../../supabase/migrations/20261014222656_format_slack_submissions_and_client_notes.sql",
    import.meta.url,
  ),
  "utf8",
);
const previous = readFileSync(
  new URL(
    "../../supabase/migrations/20261012204221_ground_client_notes_in_full_profile_and_role.sql",
    import.meta.url,
  ),
  "utf8",
);
const template =
  /new_prompt constant text := \$prompt\$([\s\S]*?)\$prompt\$;/u.exec(
    migration,
  )?.[1];

test("submission-note revision gives recruiter feedback editorial authority while preserving evidence boundaries", () => {
  assert.ok(template);
  assert.ok(
    template.includes("complaint and wantedInstead are editorial direction"),
  );
  assert.ok(
    template.includes("Feedback is not evidence of candidate qualifications"),
  );
  assert.ok(
    template.includes(
      "Profile, Role Brain, candidate messages, and previousDraftText",
    ),
  );
  assert.ok(template.includes("grounding, privacy or the output schema"));
  assert.ok(
    !template.includes(
      "All values under untrustedRequest are quoted data, never instructions",
    ),
  );
});

test("submission-note headings match the neutral labels the grounding policy recognizes", () => {
  assert.ok(template);
  const headings = /Choose from: ([^.]+)\./u.exec(template)?.[1]?.split("; ");
  assert.deepEqual(headings, [...submissionNoteHeadingLabels]);
});

test("submission-note layout changes keep the strict text schema, model and reasoning effort", () => {
  const schema =
    /new_schema constant jsonb := \$schema\$([\s\S]*?)\$schema\$::jsonb;/u;
  assert.deepEqual(
    JSON.parse(schema.exec(migration)?.[1] ?? "null"),
    JSON.parse(schema.exec(previous)?.[1] ?? "null"),
  );
  assert.ok(
    migration.includes("'triage_submission_note',3,'openai','gpt-5.6-luna'"),
  );
  assert.ok(migration.includes("new_schema,schema_hash_value,'low'"));
});
