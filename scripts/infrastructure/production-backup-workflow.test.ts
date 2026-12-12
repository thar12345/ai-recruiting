import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const workflow = readFileSync(
  fileURLToPath(
    new URL("../../.github/workflows/backup-production.yml", import.meta.url),
  ),
  "utf8",
);
const regressionWorkflow = readFileSync(
  fileURLToPath(
    new URL("../../.github/workflows/regression.yml", import.meta.url),
  ),
  "utf8",
);

test("runs daily and manually only through the protected backup environment", () => {
  assert.match(workflow, /schedule:[\s\S]*cron: "17 5 \* \* \*"/u);
  assert.match(workflow, /workflow_dispatch:/u);
  assert.match(workflow, /environment: production-backup/u);
  assert.match(workflow, /group: release-lane\s+queue: max/u);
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
  assert.match(
    workflow,
    /Configure destination AWS credentials[\s\S]*id: destination_credentials[\s\S]*if: always\(\)/u,
  );
  const destinationSteps = workflow.slice(
    workflow.indexOf("- name: Configure destination AWS credentials"),
  );
  assert.doesNotMatch(
    destinationSteps,
    /SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY/u,
  );
});

test("reports each reachable workflow outcome to the external monitor", () => {
  assert.match(
    workflow,
    /Report backup workflow result[\s\S]*if: always\(\) && steps\.destination_credentials\.outcome == 'success'/u,
  );
  assert.match(workflow, /JOB_STATUS: \$\{\{ job\.status \}\}/u);
  assert.match(workflow, /aws cloudwatch put-metric-data/u);
  assert.match(workflow, /--namespace Provena\/ProductionBackup/u);
  assert.match(workflow, /MetricName=WorkflowFailure/u);
  assert.match(workflow, /Name=Environment,Value=production/u);
  assert.ok(
    workflow.indexOf("- name: Record completion evidence") <
      workflow.indexOf("- name: Report backup workflow result"),
  );
});

test("captures, publishes, restores locally, and records completion in order", () => {
  assert.match(workflow, /backup:production:create/u);
  assert.match(workflow, /backup:production:publish/u);
  assert.match(workflow, /Publish and round-trip production backup/u);
  assert.match(
    workflow,
    /Prepare isolated local recovery target[\s\S]*pnpm local:setup/u,
  );
  assert.match(
    workflow,
    /Verify isolated production backup recovery[\s\S]*pnpm backup:production:verify --\s+"\$\{\{ steps\.capture\.outputs\.backup_id \}\}"/u,
  );
  assert.match(
    workflow,
    /completions\/\$\{\{ steps\.capture\.outputs\.backup_id \}\}[.]json/u,
  );
  assert.match(
    workflow,
    /Exact-version download, isolated PostgreSQL 17 restore, readability, and cleanup checks: passed/u,
  );

  const publishIndex = workflow.indexOf(
    "- name: Publish and round-trip production backup",
  );
  const localSetupIndex = workflow.indexOf(
    "- name: Prepare isolated local recovery target",
  );
  const recoveryIndex = workflow.indexOf(
    "- name: Verify isolated production backup recovery",
  );
  const summaryIndex = workflow.indexOf("- name: Record completion evidence");
  assert.ok(publishIndex < localSetupIndex);
  assert.ok(localSetupIndex < recoveryIndex);
  assert.ok(recoveryIndex < summaryIndex);
});

test("uses only destination configuration during isolated recovery", () => {
  const recoveryStep = workflow.slice(
    workflow.indexOf("- name: Verify isolated production backup recovery"),
    workflow.indexOf("- name: Record completion evidence"),
  );
  assert.match(
    recoveryStep,
    /AWS_BACKUP_BUCKET: \$\{\{ vars\.AWS_BACKUP_BUCKET \}\}/u,
  );
  assert.match(
    recoveryStep,
    /AWS_BACKUP_KMS_KEY_ARN: \$\{\{ vars\.AWS_BACKUP_KMS_KEY_ARN \}\}/u,
  );
  assert.match(recoveryStep, /AWS_REGION: \$\{\{ vars\.AWS_REGION \}\}/u);
  assert.doesNotMatch(recoveryStep, /BACKUP_DATABASE_URL/u);
  assert.doesNotMatch(recoveryStep, /SUPABASE_STORAGE_S3_/u);
});

test("failed restore diagnostics report only a SQLSTATE and the isolated COPY table", () => {
  const recoveryStep = workflow.slice(
    workflow.indexOf("- name: Verify isolated production backup recovery"),
    workflow.indexOf("- name: Record completion evidence"),
  );
  const script = recoveryStep
    .split("        run: |\n")[1]
    ?.trimEnd()
    .replace(/^ {10}/gmu, "")
    .replace("${{ steps.capture.outputs.backup_id }}", "2026-11-16/42-1");
  assert.ok(script);
  const session = `supabase_admin@provena_recovery_${"a".repeat(32)}`;
  const logPrefix = "172.19.0.2 2026-11-16 13:50:00.001 UTC [428]";
  const shell = `
pnpm() {
  if [ "$1" = exec ]; then printf '%s\\n' 'supabase_db_provena-os-${"b".repeat(29)}'; else return 1; fi
}
date() { printf '%s\\n' '2026-11-16T13:49:00Z'; }
docker() {
  if [ "$1" = exec ]; then return 0; fi
  cat <<'POSTGRES_LOG'
${logPrefix} supabase_admin@postgres ERROR:  22000: unrelated fixture
${logPrefix} ${session} ERROR:  55000: synthetic error text
${logPrefix} ${session} DETAIL:  synthetic row values
${logPrefix} ${session} STATEMENT:  COPY app.send_release_batches (field) FROM stdin;
POSTGRES_LOG
}
${script}
`;
  const result = spawnSync("bash", ["-eu", "-c", shell], { encoding: "utf8" });
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stderr, "");
  assert.equal(
    result.stdout,
    "Isolated backup restore PostgreSQL error: sqlstate=55000 table=app.send_release_batches\n",
  );
});

test("does not persist backup data as GitHub artifacts or delete retained objects", () => {
  assert.doesNotMatch(workflow, /upload-artifact/u);
  assert.doesNotMatch(workflow, /--delete|s3:Delete|rm -/u);
});

test("runs the real local recovery smoke in scheduled and manual regression", () => {
  const setup = regressionWorkflow.indexOf(
    "- name: Reset and provision local infrastructure",
  );
  const recovery = regressionWorkflow.indexOf(
    "- name: Smoke-test isolated backup recovery",
  );
  const clean = regressionWorkflow.indexOf(
    "- name: Verify repository stayed clean",
  );
  assert.match(
    regressionWorkflow,
    /Smoke-test isolated backup recovery[\s\S]*pnpm backup:recovery:smoke/u,
  );
  assert.ok(setup < recovery);
  assert.ok(recovery < clean);
});

test("orders database contract tests before drift and recovery", () => {
  const orderedSteps = [
    "- name: Reset and provision local infrastructure",
    "- name: Run database contract tests",
    "- name: Verify database drift",
    "- name: Prepare a clean recovery source",
    "- name: Verify Sending observation concurrency",
    "- name: Smoke-test isolated backup recovery",
    "- name: Reprovision runtime logins after recovery",
    "- name: Install the acceptance browser",
    "- name: Smoke-test the local workflow runtime",
    "- name: Verify enrollment-control concurrency",
    "- name: Verify repository stayed clean",
  ].map((step) => regressionWorkflow.indexOf(step));

  assert.ok(orderedSteps.every((index) => index >= 0));
  assert.ok(
    orderedSteps.every(
      (index, position) =>
        position === 0 || orderedSteps[position - 1]! < index,
    ),
  );
});

test("runs Sending observation concurrency against the provisioned local database", () => {
  assert.match(
    regressionWorkflow,
    /Verify Sending observation concurrency[\s\S]*run: pnpm test:sending-observation-concurrency/u,
  );
});

test("runs enrollment-control concurrency against the provisioned local database", () => {
  assert.match(
    regressionWorkflow,
    /Verify enrollment-control concurrency[\s\S]*run: pnpm test:enrollment-control-concurrency/u,
  );
});

test("backup capture and recovery use the released production source, not main head", () => {
  assert.match(workflow, /actions: read/u);
  assert.match(workflow, /release-batches-cli[.]ts production-source/u);
  assert.match(workflow, /ref: \$\{\{ steps[.]source[.]outputs[.]sha \}\}/u);
  assert.match(
    workflow,
    /APP_VERSION: \$\{\{ steps[.]source[.]outputs[.]sha \}\}/u,
  );
  assert.ok(
    workflow.indexOf("Check out the released production source") <
      workflow.indexOf("Install dependencies"),
  );
  assert.ok(
    workflow.indexOf("Select the released production source") <
      workflow.indexOf("secrets.BACKUP_DATABASE_URL"),
  );
});
