import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const workflow = readFileSync(
  fileURLToPath(
    new URL("../../.github/workflows/recovery-drills.yml", import.meta.url),
  ),
  "utf8",
);

function step(name: string, nextName?: string): string {
  const start = workflow.indexOf(`- name: ${name}`);
  const end =
    nextName === undefined
      ? workflow.length
      : workflow.indexOf(`- name: ${nextName}`, start);
  assert.notEqual(start, -1, `missing step: ${name}`);
  assert.notEqual(end, -1, `missing next step: ${nextName}`);
  return workflow.slice(start, end);
}

test("keeps recovery manual, protected, and serialized", () => {
  assert.match(
    workflow,
    /workflow_dispatch:\s+inputs:\s+backup_id:[\s\S]*required: true[\s\S]*confirm_recovery_project_ref:[\s\S]*required: true/u,
  );
  assert.doesNotMatch(workflow, /(?:schedule|pull_request|push):/u);
  assert.match(workflow, /permissions:\s+contents: read\s+id-token: write/u);
  assert.match(workflow, /group: production-recovery/u);
  assert.match(workflow, /cancel-in-progress: false/u);
  assert.match(workflow, /environment: production-recovery/u);
  assert.match(workflow, /runs-on: ubuntu-24[.]04/u);
  assert.match(workflow, /timeout-minutes: 60/u);
});

test("uses the repository-pinned toolchain from the exact main revision", () => {
  const authorization = step(
    "Authorize the dedicated recovery target",
    "Set up Docker",
  );
  assert.match(authorization, /GITHUB_REF.*refs\/heads\/main/u);
  assert.match(authorization, /git rev-parse HEAD.*GITHUB_SHA/u);
  assert.match(
    authorization,
    /CONFIRM_RECOVERY_PROJECT_REF.*RECOVERY_SUPABASE_PROJECT_REF/u,
  );

  assert.match(
    workflow,
    /actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1/u,
  );
  assert.match(
    workflow,
    /docker\/setup-docker-action@77e84dbf09b47d1e29270283c22f16145aa85ca1[\s\S]*version: v29[.]7[.]2/u,
  );
  assert.match(
    workflow,
    /actions\/setup-node@820762786026740c76f36085b0efc47a31fe5020/u,
  );
  assert.match(workflow, /test "\$\(pnpm --version\)" = "11[.]24[.]0"/u);
  assert.match(workflow, /pnpm install --frozen-lockfile/u);

  for (const action of workflow.matchAll(/uses: ([^\s]+)\s/gu)) {
    assert.match(action[1] ?? "", /@[0-9a-f]{40}$/u);
  }
});

test("downloads one exact retained backup with read-only OIDC credentials", () => {
  const credentials = step(
    "Configure read-only AWS restore credentials",
    "Download exact retained backup",
  );
  assert.match(
    credentials,
    /aws-actions\/configure-aws-credentials@e6de054238d6b7531b4efff3b6587d9aade6a06c/u,
  );
  assert.match(
    credentials,
    /role-to-assume: \$\{\{ vars[.]AWS_RESTORE_ROLE_ARN \}\}/u,
  );
  assert.match(credentials, /output-credentials: true/u);
  assert.match(credentials, /output-env-credentials: false/u);
  assert.match(credentials, /unset-current-credentials: true/u);

  const download = step(
    "Download exact retained backup",
    "Preflight hosted recovery",
  );
  assert.match(
    download,
    /AWS_ACCESS_KEY_ID: \$\{\{ steps[.]restore_credentials[.]outputs[.]aws-access-key-id \}\}/u,
  );
  assert.match(
    download,
    /AWS_SECRET_ACCESS_KEY: \$\{\{ steps[.]restore_credentials[.]outputs[.]aws-secret-access-key \}\}/u,
  );
  assert.match(
    download,
    /AWS_SESSION_TOKEN: \$\{\{ steps[.]restore_credentials[.]outputs[.]aws-session-token \}\}/u,
  );
  assert.match(download, /AWS_RESTORE_ROLE_ARN/u);
  assert.match(
    download,
    /pnpm backup:production:download --\s+"\$\{BACKUP_ID\}" "\$\{BUNDLE_DIRECTORY\}"/u,
  );
});

test("preflights the exact bundle before any recovery-target mutation", () => {
  const preflight = step(
    "Preflight hosted recovery",
    "Restore and verify the hosted backup",
  );
  assert.match(preflight, /id: preflight/u);
  assert.match(preflight, /DIRECT_URL: \$\{\{ secrets[.]DIRECT_URL \}\}/u);
  assert.match(
    preflight,
    /SUPABASE_STORAGE_S3_ACCESS_KEY_ID: \$\{\{ secrets[.]SUPABASE_STORAGE_S3_ACCESS_KEY_ID \}\}/u,
  );
  assert.match(
    preflight,
    /SUPABASE_STORAGE_S3_ENDPOINT: \$\{\{ vars[.]SUPABASE_STORAGE_S3_ENDPOINT \}\}/u,
  );
  assert.match(
    preflight,
    /pnpm backup:production:restore:hosted -- preflight\s+"\$\{BACKUP_ID\}" "\$\{BUNDLE_DIRECTORY\}" "\$\{CONFIRM_RECOVERY_PROJECT_REF\}"/u,
  );
  assert.doesNotMatch(preflight, /AWS_/u);
  assert.ok(
    workflow.indexOf("- name: Download exact retained backup") <
      workflow.indexOf("- name: Preflight hosted recovery"),
  );
  assert.ok(
    workflow.indexOf("- name: Preflight hosted recovery") <
      workflow.indexOf("- name: Restore and verify the hosted backup"),
  );
});

test("restores only into the isolated hosted recovery project", () => {
  const restore = step(
    "Restore and verify the hosted backup",
    "Reset and verify the recovery target",
  );
  assert.match(restore, /id: restore/u);
  assert.match(restore, /DIRECT_URL: \$\{\{ secrets[.]DIRECT_URL \}\}/u);
  assert.match(restore, /PRODUCTION_SUPABASE_PROJECT_REF/u);
  assert.match(restore, /STAGING_SUPABASE_PROJECT_REF/u);
  assert.match(restore, /SUPABASE_PROJECT_REF/u);
  assert.match(restore, /SUPABASE_REGION/u);
  assert.match(restore, /SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY/u);
  assert.match(
    restore,
    /pnpm backup:production:restore:hosted -- restore\s+"\$\{BACKUP_ID\}" "\$\{BUNDLE_DIRECTORY\}" "\$\{CONFIRM_RECOVERY_PROJECT_REF\}"/u,
  );
  assert.doesNotMatch(restore, /AWS_/u);
});

test("always resets the dedicated recovery target after an attempted drill", () => {
  const cleanup = step(
    "Reset and verify the recovery target",
    "Remove the downloaded recovery bundle",
  );
  assert.match(cleanup, /id: cleanup/u);
  assert.match(
    cleanup,
    /if: \$\{\{ always\(\) && steps[.]preflight[.]outcome == 'success' \}\}/u,
  );
  assert.match(cleanup, /SUPABASE_STORAGE_S3_ENDPOINT/u);
  assert.match(
    cleanup,
    /pnpm backup:production:restore:hosted -- cleanup\s+"\$\{CONFIRM_RECOVERY_PROJECT_REF\}"/u,
  );
  assert.doesNotMatch(cleanup, /AWS_/u);
  assert.ok(
    workflow.indexOf("- name: Restore and verify the hosted backup") <
      workflow.indexOf("- name: Reset and verify the recovery target"),
  );
});

test("removes downloaded bytes and records only successful non-sensitive evidence", () => {
  const removal = step(
    "Remove the downloaded recovery bundle",
    "Record successful recovery evidence",
  );
  assert.match(removal, /id: remove_bundle/u);
  assert.match(removal, /if: \$\{\{ always\(\) \}\}/u);
  assert.match(removal, /RUNNER_TEMP.*provena-production-recovery-/u);
  assert.match(removal, /rm -rf -- "\$\{BUNDLE_DIRECTORY\}"/u);

  const evidence = step("Record successful recovery evidence");
  assert.match(evidence, /steps[.]restore[.]outcome == 'success'/u);
  assert.match(evidence, /steps[.]cleanup[.]outcome == 'success'/u);
  assert.match(evidence, /steps[.]remove_bundle[.]outcome == 'success'/u);
  assert.match(evidence, /GITHUB_STEP_SUMMARY/u);
  assert.match(evidence, /Exact retained object versions and checksums/u);
  assert.match(evidence, /Hosted database and classified Storage restore/u);
  assert.match(evidence, /Classified Storage buckets/u);
  assert.match(evidence, /Auth users\/identities/u);
  assert.match(evidence, /login-capable Provena roles/u);
  assert.match(evidence, /Recovery target cleanup/u);
  assert.doesNotMatch(evidence, /DIRECT_URL|AWS_ACCESS_KEY|AWS_SECRET/u);
});

test("does not expose production sources, product credentials, or backup artifacts", () => {
  assert.doesNotMatch(workflow, /BACKUP_DATABASE_URL/u);
  assert.doesNotMatch(workflow, /SUPABASE_ACCESS_TOKEN/u);
  assert.doesNotMatch(workflow, /INNGEST_|SENTRY_|VERCEL_/u);
  assert.doesNotMatch(workflow, /upload-artifact|download-artifact/u);
});
