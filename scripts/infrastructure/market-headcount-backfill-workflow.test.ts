import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(
  new URL(
    "../../.github/workflows/market-headcount-backfill.yml",
    import.meta.url,
  ),
  "utf8",
);

test("the market headcount backfill is manual, production-scoped and serialized with releases", () => {
  assert.match(source, /on:\n  workflow_dispatch:/u);
  assert.doesNotMatch(source, /schedule:|pull_request:|push:/u);
  assert.match(source, /operate:\n    needs: verify-source/u);
  assert.match(source, /environment: production/u);
  assert.match(source, /group: release-lane/u);
  assert.match(source, /cancel-in-progress: false/u);
  assert.match(
    source,
    /confirm_production_project_ref:\n[^\n]+\n        required: true/u,
  );
  assert.match(source, /request_json:\n[^\n]+\n        required: true/u);
  assert.match(source, /refs\/heads\/release-candidate\/\$\{GITHUB_SHA\}/u);
  assert.match(source, /all\(\["CI", "Database"\]/u);
  assert.match(
    source,
    /test "\$CONFIRM_PRODUCTION_PROJECT_REF" = "\$PRODUCTION_SUPABASE_PROJECT_REF"/u,
  );
});

test("request JSON crosses only an environment/file boundary and never enters shell source", () => {
  const runs = [
    ...source.matchAll(/^ {8}run: ?([^\n]*)(?:\n((?: {10}.*\n)*))?/gmu),
  ];
  assert.ok(runs.length >= 4);
  for (const run of runs) assert.doesNotMatch(run[0], /\$\{\{\s*inputs\./u);
  assert.match(source, /value.length > 4096/u);
  assert.match(source, /mode: 0o600/u);
  assert.match(source, /market-headcount-backfill\.ts production/u);
});

test("the operator reaches only the database and no provider, and keeps no artifact", () => {
  assert.deepEqual(
    [...source.matchAll(/\$\{\{\s*secrets\.([A-Z_]+)\s*\}\}/gu)].map(
      (match) => match[1],
    ),
    ["DIRECT_URL"],
  );
  assert.doesNotMatch(
    source,
    /CRUSTDATA_API_KEY|OPENAI_API_KEY|EXA_API_KEY|INSTANTLY_API_KEY|upload-artifact/u,
  );
});
