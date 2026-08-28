import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const workflow = readFileSync(
  fileURLToPath(
    new URL("../../.github/workflows/backup-production.yml", import.meta.url),
  ),
  "utf8",
);

test("runs daily and manually only through the protected backup environment", () => {
  assert.match(workflow, /schedule:[\s\S]*cron: "17 5 \* \* \*"/u);
  assert.match(workflow, /workflow_dispatch:/u);
  assert.match(workflow, /environment: production-backup/u);
  assert.match(workflow, /group: production-backup/u);
  assert.match(workflow, /cancel-in-progress: false/u);
  assert.match(workflow, /timeout-minutes: 30/u);
  assert.match(workflow, /test "\$\{GITHUB_REF\}" = "refs\/heads\/main"/u);
});

test("uses only short-lived AWS OIDC destination credentials", () => {
  assert.match(workflow, /id-token: write/u);
  assert.match(
    workflow,
    /aws-actions\/configure-aws-credentials@e6de054238d6b7531b4efff3b6587d9aade6a06c/u,
  );
  assert.match(
    workflow,
    /role-to-assume: \$\{\{ vars\.AWS_BACKUP_ROLE_ARN \}\}/u,
  );
  assert.match(workflow, /unset-current-credentials: true/u);
  const destinationSteps = workflow.slice(
    workflow.indexOf("- name: Configure destination AWS credentials"),
  );
  assert.doesNotMatch(
    destinationSteps,
    /SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY/u,
  );
});

test("captures, publishes, verifies, and records completion without GitHub artifacts or deletion", () => {
  assert.match(workflow, /backup:production:create/u);
  assert.match(workflow, /backup:production:publish/u);
  assert.match(workflow, /Publish and round-trip production backup/u);
  assert.match(
    workflow,
    /completions\/\$\{\{ steps\.capture\.outputs\.backup_id \}\}[.]json/u,
  );
  assert.doesNotMatch(workflow, /upload-artifact/u);
  assert.doesNotMatch(workflow, /--delete|s3:Delete|rm -/u);
});
