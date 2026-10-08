import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const workflow = readFileSync(
  fileURLToPath(
    new URL("../../.github/workflows/recovery-cleanup.yml", import.meta.url),
  ),
  "utf8",
);

test("cleanup is a manual, serialized action against the protected recovery project", () => {
  assert.match(
    workflow,
    /workflow_dispatch:\s+inputs:\s+confirm_recovery_project_ref:[\s\S]*required: true/u,
  );
  assert.doesNotMatch(workflow, /(?:schedule|pull_request|push):/u);
  assert.match(workflow, /permissions:\s+contents: read/u);
  assert.doesNotMatch(workflow, /id-token: write/u);
  assert.match(workflow, /group: production-recovery/u);
  assert.match(workflow, /cancel-in-progress: false/u);
  assert.match(workflow, /environment: production-recovery/u);
  assert.match(workflow, /GITHUB_REF.*refs\/heads\/main/u);
  assert.match(workflow, /git rev-parse HEAD.*GITHUB_SHA/u);
  assert.match(
    workflow,
    /CONFIRM_RECOVERY_PROJECT_REF.*RECOVERY_SUPABASE_PROJECT_REF/u,
  );
});

test("cleanup regenerates the database client and uses only recovery credentials", () => {
  assert.match(workflow, /pnpm install --frozen-lockfile/u);
  assert.match(workflow, /pnpm db:generate/u);
  assert.match(workflow, /DIRECT_URL: \$\{\{ secrets[.]DIRECT_URL \}\}/u);
  assert.match(workflow, /PRODUCTION_SUPABASE_PROJECT_REF/u);
  assert.match(workflow, /STAGING_SUPABASE_PROJECT_REF/u);
  assert.match(workflow, /SUPABASE_PROJECT_REF/u);
  assert.match(workflow, /SUPABASE_STORAGE_S3_ACCESS_KEY_ID/u);
  assert.match(workflow, /SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY/u);
  assert.match(
    workflow,
    /pnpm backup:production:restore:hosted -- cleanup\s+"\$\{CONFIRM_RECOVERY_PROJECT_REF\}"/u,
  );
  assert.doesNotMatch(workflow, /BACKUP_DATABASE_URL|SUPABASE_ACCESS_TOKEN/u);
  assert.doesNotMatch(workflow, /AWS_BACKUP_ROLE_ARN|AWS_RESTORE_ROLE_ARN/u);
  assert.doesNotMatch(workflow, /configure-aws-credentials/u);
  assert.doesNotMatch(workflow, /backup:production:download|-- restore/u);
  assert.doesNotMatch(workflow, /upload-artifact|download-artifact/u);
});
