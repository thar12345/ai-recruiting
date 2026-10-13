import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function workflow(name: string) {
  return readFileSync(
    new URL(`../../.github/workflows/${name}.yml`, import.meta.url),
    "utf8",
  );
}
const controller = workflow("release-batches");
const observer = workflow("observe-release-batch");
const health = readFileSync(
  new URL("./observe-release-health.sh", import.meta.url),
  "utf8",
);
const staging = workflow("deploy-staging");
const production = workflow("deploy-production");

test("all release mutations and observations share one non-canceling queue", () => {
  for (const source of [controller, observer, staging, production]) {
    assert.match(
      source,
      /concurrency:\s+group: release-lane\s+queue: max\s+cancel-in-progress: false/u,
    );
    assert.doesNotMatch(source, /cancel-in-progress: true/u);
  }
});
test("the scheduler uses trusted main, no checked-out run artifacts, and bounded runner time", () => {
  assert.match(controller, /cron: "7-59\/10 \* \* \* \*"/u);
  assert.match(controller, /ref: main/u);
  assert.match(controller, /persist-credentials: false/u);
  assert.match(
    controller,
    /head_repository[.]full_name == github[.]repository/u,
  );
  assert.match(controller, /timeout-minutes: 10/u);
  assert.doesNotMatch(controller, /download-artifact|secrets[.]|sleep /u);
  assert.match(controller, /actions: write/u);
  assert.match(controller, /deployments: write/u);
  assert.match(controller, /issues: write/u);
});
test("candidate deploys retain exact CI checks and record immutable source metadata", () => {
  for (const source of [staging, production]) {
    assert.match(source, /release-batches-cli[.]ts claim/u);
    assert.match(source, /release-batches-cli[.]ts manual/u);
    assert.equal(
      source.match(/--meta="provenaReleaseSha=\$\{APP_VERSION\}"/gu)?.length,
      2,
    );
  }
  assert.match(staging, /test "\$\{MAINTENANCE_REQUESTED\}" = "false"/u);
  assert.match(production, /echo "bootstrap_foundation=false"/u);
  assert.match(production, /echo "sourcing_contract_bridge=false"/u);
});
test("observation claims first, validates canonical identity and gates, then records success last", () => {
  assert.ok(
    observer.indexOf("release-batches-cli.ts claim") <
      observer.indexOf("secrets.HEALTHCHECK_TOKEN"),
  );
  assert.ok(
    observer.indexOf("release-batches-cli.ts claim") <
      observer.indexOf("Wake release controller"),
  );
  assert.match(health, /[.]meta[.]provenaReleaseSha == \$sha/u);
  assert.match(health, /[.]projectId == \$project/u);
  assert.match(health, /[.]schemaRevision == \$head/u);
  assert.match(health, /[.]sendingReleaseEnabled == \(\$sending == "1"\)/u);
  assert.match(health, /[.]latestSync[.]appVersion == \$app_version/u);
  assert.match(health, /[.]data[.]output == \{"status":"ok"\}/u);
  assert.doesNotMatch(
    observer,
    /DIRECT_URL|DATABASE_URL|INSTANTLY_API_KEY|SLACK_BOT_TOKEN|OPENAI_API_KEY|CRUSTDATA_API_KEY/u,
  );
  assert.doesNotMatch(observer, /request POST[\s\S]*\/syncs/u);
});
test("observations verify the same exact active registry and trigger inventory as staging admission", () => {
  const start = '          app_file="${RUNNER_TEMP}/staging-inngest-app.json"';
  const end = "      - name: Run hosted infrastructure canary";
  function registry(source: string) {
    return source
      .slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)))
      .trim();
  }
  assert.ok(registry(staging).length > 1000);
  const staged = registry(staging)
    .split("\n")
    .map((line) => line.trim())
    .join("\n");
  const observed = health
    .slice(health.indexOf("app_file="), health.indexOf("\ncheck=canary"))
    .trim();
  assert.equal(
    observed
      .split("\n")
      .map((line) => line.trim())
      .join("\n"),
    staged,
  );
});

test("maintenance and sending-health workflows cannot replace or mutate a healthy held batch", () => {
  for (const name of [
    "prepare-staging-maintenance",
    "prepare-production-sourcing-maintenance",
    "backup-staging-maintenance",
    "backup-production-sourcing-maintenance",
    "scoped-sending-health",
  ]) {
    const source = workflow(name);
    assert.match(source, /group: release-lane\s+queue: max/u);
    assert.match(source, /deployments: read/u);
    assert.match(source, /release-batches-cli[.]ts manual/u);
  }
});

test("every automated child explicitly wakes the controller even on failure", () => {
  for (const source of [observer, staging, production]) {
    assert.match(source, /actions: write/u);
    assert.match(source, /name: Wake release controller\s+if: always\(\)/u);
    assert.match(
      source,
      /actions\/workflows\/release-batches[.]yml\/dispatches/u,
    );
    assert.match(source, /"ref":"main","inputs":\{"operation":"tick"\}/u);
  }
  assert.match(observer, /timeout-minutes: 155/u);
  assert.match(observer, /release-batches-cli[.]ts observe/u);
  assert.match(health, /idempotencyKey:\$key/u);
  assert.match(health, /OBSERVATION_SAMPLE/u);
  assert.match(health, /completion_not_observed/u);
});

test("controller wake is queued before any hosted effect so a failed handoff cannot mislabel a cutover", () => {
  assert.ok(
    staging.indexOf("Wake release controller") <
      staging.indexOf("Preflight staging release configuration"),
  );
  assert.ok(
    production.indexOf("Wake release controller") <
      production.indexOf("Preflight production release configuration"),
  );
  assert.ok(
    observer.indexOf("Wake release controller") <
      observer.indexOf("Observe the full staging health window"),
  );
  for (const source of [observer, staging, production]) {
    const start = source.indexOf("- name: Wake release controller");
    const end = source.indexOf("\n      - name:", start + 1);
    assert.doesNotMatch(source.slice(start, end), /continue-on-error/u);
  }
});
