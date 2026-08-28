import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const workflow = readFileSync(
  fileURLToPath(
    new URL("../../.github/workflows/deploy-staging.yml", import.meta.url),
  ),
  "utf8",
);

function step(name: string, nextName: string): string {
  const start = workflow.indexOf(`- name: ${name}`);
  const end = workflow.indexOf(`- name: ${nextName}`, start);
  assert.notEqual(start, -1, `missing step: ${name}`);
  assert.notEqual(end, -1, `missing next step: ${nextName}`);
  return workflow.slice(start, end);
}

test("keeps one protected manual staging release boundary", () => {
  assert.match(workflow, /workflow_dispatch:/u);
  assert.match(workflow, /environment: staging/u);
  assert.match(workflow, /group: release-staging/u);
  assert.match(workflow, /cancel-in-progress: false/u);
  assert.match(workflow, /VERCEL_WEB_PROJECT_ID/u);
  assert.match(workflow, /VERCEL_WORKFLOWS_PROJECT_ID/u);
  assert.match(workflow, /provena-web-staging/u);
  assert.match(workflow, /provena-workflows-staging/u);
  assert.equal(
    workflow.match(/\/v9\/projects\/\$\{VERCEL_PROJECT_ID\}\/domains/gu)
      ?.length,
    2,
  );
  assert.equal(workflow.match(/\([.]domains \| length\) == 1/gu)?.length, 2);
  assert.equal(
    workflow.match(/\/v10\/projects\/\$\{VERCEL_PROJECT_ID\}\/env/gu)?.length,
    2,
  );
  assert.equal(
    workflow.match(/[.]envs == \[\] and [.]hiddenProductionEnvCount == 0/gu)
      ?.length,
    2,
  );
});

test("migrates once before cutting over workflows and then web", () => {
  const orderedSteps = [
    "Build staging web candidate",
    "Retain staging web candidate",
    "Build staging workflow candidate",
    "Preflight staging release configuration",
    "Preflight staging Inngest API",
    "Preflight serving web deployment compatibility",
    "Preflight serving workflow deployment compatibility",
    "Provision hosted database",
    "Recheck serving web deployment after migration",
    "Recheck serving workflow deployment after migration",
    "Deploy staging workflow candidate",
    "Check staging workflow candidate",
    "Cut over staging workflow project domain",
    "Sync and verify staging workflow registry",
    "Run hosted infrastructure canary",
    "Restore staging web candidate",
    "Deploy staging web candidate",
    "Cut over staging web project domain",
    "Record deployment evidence",
  ];
  const indexes = orderedSteps.map((name) =>
    workflow.indexOf(`- name: ${name}`),
  );
  assert.equal(
    indexes.every((index) => index >= 0),
    true,
  );
  assert.deepEqual(
    indexes,
    [...indexes].sort((left, right) => left - right),
  );
  assert.equal(
    workflow.match(/pnpm db:hosted:provision -- staging/gu)?.length,
    1,
  );
});

test("verifies staged production candidates before either canonical cutover", () => {
  const workflowDeploy = step(
    "Deploy staging workflow candidate",
    "Check staging workflow candidate",
  );
  const webDeploy = step(
    "Deploy staging web candidate",
    "Check staging web candidate liveness",
  );
  for (const deployment of [workflowDeploy, webDeploy]) {
    assert.match(deployment, /vercel@\$\{VERCEL_CLI_VERSION\} deploy/u);
    assert.match(deployment, /--prebuilt/u);
    assert.match(deployment, /--prod/u);
    assert.match(deployment, /--skip-domain/u);
  }
  assert.equal(
    workflow.match(/pull --yes --environment=production/gu)?.length,
    2,
  );
  assert.equal(
    workflow.match(/vercel@\$\{VERCEL_CLI_VERSION\} build --prod/gu)?.length,
    2,
  );
  assert.match(workflow, /\.target == "production"/u);
  assert.match(workflow, /staging-workflows-before-cutover[.]json/u);
  assert.match(workflow, /staging-web-before-cutover[.]json/u);
  assert.match(workflow, /https:\/\/provena-workflows-staging[.]vercel[.]app/u);
  assert.match(workflow, /https:\/\/provena-web-staging[.]vercel[.]app/u);
  const workflowCutover = step(
    "Cut over staging workflow project domain",
    "Check canonical staging workflow",
  );
  const webCutover = step(
    "Cut over staging web project domain",
    "Check canonical staging web liveness",
  );
  assert.match(workflowCutover, /vercel@\$\{VERCEL_CLI_VERSION\} promote/u);
  assert.match(webCutover, /vercel@\$\{VERCEL_CLI_VERSION\} promote/u);
  assert.match(workflowCutover, /--yes/u);
  assert.match(webCutover, /--yes/u);
  assert.equal(workflow.match(/[.]id == \$candidate_id/gu)?.length, 2);
  assert.equal(
    workflow.match(/\("https:\/\/" \+ [.]url\) == \$candidate_url/gu)?.length,
    2,
  );
  assert.doesNotMatch(workflow, /vercel@\$\{VERCEL_CLI_VERSION\} alias set/u);
});

test("injects only the workflow runtime's generic infrastructure values", () => {
  const deployment = step(
    "Deploy staging workflow candidate",
    "Check staging workflow candidate",
  );
  const runtimeNames = [...deployment.matchAll(/--env="([^=]+)=/gu)].map(
    (match) => match[1],
  );
  assert.deepEqual(runtimeNames.sort(), [
    "APP_ENV",
    "APP_ORIGIN",
    "APP_VERSION",
    "HEALTHCHECK_TOKEN",
    "INNGEST_EVENT_KEY",
    "INNGEST_SIGNING_KEY",
    "INNGEST_SIGNING_KEY_FALLBACK",
    "LOG_LEVEL",
    "OTEL_SERVICE_NAME",
    "WORKER_DATABASE_URL",
  ]);
  assert.doesNotMatch(
    deployment,
    /--env="(?:DIRECT_URL|INNGEST_API_KEY|VERCEL_TOKEN|WEB_DATABASE_URL)=/u,
  );
});

test("builds and deploys the complete generic web runtime projection", () => {
  const build = step(
    "Build staging web candidate",
    "Retain staging web candidate",
  );
  assert.match(build, /NEXT_PUBLIC_APP_ENV: staging/u);
  assert.match(build, /NEXT_PUBLIC_SUPABASE_URL: \$\{\{/u);
  assert.match(build, /NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: \$\{\{/u);
  assert.doesNotMatch(build, /--build-env/u);

  const deployment = step(
    "Deploy staging web candidate",
    "Check staging web candidate liveness",
  );
  const runtimeNames = [...deployment.matchAll(/--env="([^=]+)=/gu)].map(
    (match) => match[1],
  );
  assert.deepEqual(runtimeNames.sort(), [
    "APP_ENV",
    "APP_ORIGIN",
    "APP_VERSION",
    "DATABASE_URL",
    "HEALTHCHECK_TOKEN",
    "INNGEST_EVENT_KEY",
    "LOG_LEVEL",
    "NEXT_PUBLIC_APP_ENV",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "NEXT_PUBLIC_SUPABASE_URL",
    "OTEL_SERVICE_NAME",
    "WORKFLOWS_ORIGIN",
  ]);
});

test("syncs the exact neutral registry and runs its hosted canary", () => {
  const sync = step(
    "Sync and verify staging workflow registry",
    "Run hosted infrastructure canary",
  );
  assert.match(sync, /INNGEST_API_KEY: \$\{\{ secrets[.]INNGEST_API_KEY \}\}/u);
  assert.match(sync, /test "\$\{INNGEST_ENVIRONMENT\}" = "staging"/u);
  assert.match(sync, /X-Inngest-Env: \$\{INNGEST_ENVIRONMENT\}/u);
  assert.match(sync, /v2\/apps\/provena-workflows\/syncs/u);
  assert.match(sync, /\.data[.]functionCount == 1/u);
  assert.match(sync, /\.data\[0\][.]id == "infrastructure-canary"/u);
  assert.match(sync, /\([.]data\[0\][.]triggers \| length\) == 0/u);

  const canary = step(
    "Run hosted infrastructure canary",
    "Restore staging web candidate",
  );
  assert.match(canary, /functions\/infrastructure-canary\/invoke/u);
  assert.match(canary, /201\|202\|409/u);
  assert.match(canary, /includeOutput=true/u);
  assert.match(canary, /[.]data[.]output == \{"status":"ok"\}/u);
});

test("preflights hosted credentials and restores exact deployments on failure", () => {
  const preflight = step(
    "Preflight staging release configuration",
    "Preflight staging Inngest API",
  );
  assert.match(preflight, /loadHostedDatabaseProvisioningConfig\("staging"\)/u);
  assert.match(preflight, /parseWebServerEnv/u);
  assert.match(preflight, /parseWorkflowsEnv/u);

  const inngestPreflight = step(
    "Preflight staging Inngest API",
    "Capture canonical staging web deployment",
  );
  assert.match(
    inngestPreflight,
    /test "\$\{INNGEST_ENVIRONMENT\}" = "staging"/u,
  );
  assert.match(inngestPreflight, /v2\/apps\/provena-workflows/u);
  assert.match(inngestPreflight, /200\|404/u);

  const recoveryStart = workflow.indexOf(
    "- name: Restore canonical deployments after failure",
  );
  assert.notEqual(recoveryStart, -1);
  const recovery = workflow.slice(recoveryStart);
  assert.match(recovery, /if: \$\{\{ failure\(\)/u);
  assert.match(recovery, /PREVIOUS_WEB_DEPLOYMENT_URL/u);
  assert.match(recovery, /PREVIOUS_WORKFLOW_DEPLOYMENT_URL/u);
  assert.match(recovery, /WEB_CANDIDATE_DEPLOYMENT_ID/u);
  assert.match(recovery, /WORKFLOW_CANDIDATE_DEPLOYMENT_ID/u);
  assert.equal(
    recovery.match(/vercel@\$\{VERCEL_CLI_VERSION\} rollback/gu)?.length,
    2,
  );
  assert.doesNotMatch(recovery, /vercel@\$\{VERCEL_CLI_VERSION\} alias set/u);
  assert.match(recovery, /PREVIOUS_WORKFLOW_FORMAT/u);
  assert.match(recovery, /"\$\{PREVIOUS_WORKFLOW_FORMAT\}" == "bootstrap"/u);
  assert.match(recovery, /retain_workflow_candidate=true/u);
  assert.match(
    recovery,
    /if \[\[ "\$\{workflows_recovered\}" == "true" \]\]; then/u,
  );
  assert.match(recovery, /staging-inngest-recovery-sync[.]json/u);
});

test("allows only the two recorded liveness bootstraps", () => {
  assert.match(workflow, /VERCEL_WEB_BOOTSTRAP_DEPLOYMENT_ID/u);
  assert.match(workflow, /VERCEL_WORKFLOWS_BOOTSTRAP_DEPLOYMENT_ID/u);
  assert.equal(
    workflow.match(/test "\$\{BOOTSTRAP_FOUNDATION\}" = "true"/gu)?.length,
    2,
  );
  assert.match(
    workflow,
    /\. == \{"reason":"initializing","status":"unavailable"\}/u,
  );
  assert.match(workflow, /\. == \{"status":"unavailable"\}/u);
});
