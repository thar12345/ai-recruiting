import assert from "node:assert/strict";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

test("LinkedIn staging release requires a same-commit snapshot and maintenance routing", () => {
  assert.match(workflow, /linkedin_staging_bridge:[\s\S]*?default: false/u);
  const preflight = step(
    "Prepare reviewed staging contract bridge",
    "Select staging serving deployments",
  );
  assert.match(preflight, /TARGET_SCHEMA_HEAD\}" = "20261129093717"/u);
  assert.match(
    preflight,
    /TARGET_SCHEMA_MINIMUM_RUNTIME\}" = "20261127081500"/u,
  );
  assert.match(
    preflight,
    /RESTORE_EVIDENCE[\s\S]*[.]head_sha == \$sha and [.]head_branch == "main"/u,
  );
  assert.match(
    preflight,
    /[.]name == "Snapshot staging maintenance"[\s\S]*[.]expired == false/u,
  );
  assert.match(
    preflight,
    /[.]data[.]isArchived == true[\s\S]*--verify-\$\{REVIEWED_BRIDGE_MODE\}-bridge/u,
  );
  assert.match(
    preflight,
    /PREVIOUS_WEB_DEPLOYMENT_ID\}" = "\$\{VERCEL_WEB_BOOTSTRAP_DEPLOYMENT_ID\}"/u,
  );
  assert.match(
    preflight,
    /PREVIOUS_WORKFLOW_DEPLOYMENT_ID\}" = "\$\{VERCEL_WORKFLOWS_BOOTSTRAP_DEPLOYMENT_ID\}"/u,
  );
  const apply = step(
    "Provision hosted database",
    "Recheck serving web deployment after migration",
  );
  assert.match(
    apply,
    /if \[\[ "\$\{EMPTY_STAGING_UPGRADE\}" == "true" \]\]; then[\s\S]*elif \[\[ "\$\{LINKEDIN_STAGING_BRIDGE\}" == "true" \]\]; then[\s\S]+verifyStagingMaintenance[\s\S]+pnpm db:hosted:provision -- staging --apply-\$\{REVIEWED_BRIDGE_MODE\}-bridge/u,
  );
  assert.match(
    workflow,
    /name: Wait for staging operator unarchive\s+if: \$\{\{ inputs.resume_archived_workflows \|\| \(inputs.linkedin_staging_bridge \|\| inputs[.]runtime_staging_bridge\) \}\}/u,
  );
});

function vercelCurlCommands(): string[] {
  const lines = workflow.split("\n");
  const commands: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line?.includes("pnpm dlx vercel@${VERCEL_CLI_VERSION} curl")) {
      continue;
    }
    const commandLines = [line];
    while (commandLines.at(-1)?.trimEnd().endsWith("\\")) {
      index += 1;
      const continuation = lines[index];
      if (continuation === undefined) {
        assert.fail("unterminated Vercel curl command");
      }
      commandLines.push(continuation);
    }
    commands.push(commandLines.join("\n"));
  }
  return commands;
}

function assertSignedRegistryProbe(source: string): void {
  assert.match(
    source,
    /INNGEST_SIGNING_KEY: \$\{\{ secrets[.]INNGEST_SIGNING_KEY \}\}/u,
  );
  assert.match(
    source,
    /printf '%s' "\$\{INNGEST_SIGNING_KEY\}" \| \\\n\s+pnpm exec tsx scripts\/infrastructure\/create-inngest-get-signature[.]ts/u,
  );
  assert.match(
    source,
    /--header "X-Inngest-Signature: \$\{registry_signature\}"/u,
  );
  assert.match(source, /[.]authentication_succeeded == true/u);
}

function assertCurrentWorkflowReadinessContract(source: string): void {
  assert.match(
    source,
    /"contactEnrichmentEnabled",\s+"instantlyProviderExecutionEnabled",\s+"minimumRuntimeSchemaRevision",[\s\S]*"schemaRevision",\s+"sendingReleaseEnabled",\s+"slackClientApprovalEnabled",\s+"snd06InactiveCampaignEnabled",\s+"status"/u,
  );
  assert.match(source, /[.]contactEnrichmentEnabled \| type == "boolean"/u);
  assert.match(
    source,
    /[.]instantlyProviderExecutionEnabled \| type == "boolean"/u,
  );
  assert.match(source, /[.]sendingReleaseEnabled \| type == "boolean"/u);
  assert.match(source, /[.]slackClientApprovalEnabled \| type == "boolean"/u);
  assert.match(source, /[.]snd06InactiveCampaignEnabled \| type == "boolean"/u);
}

function assertCompatibleWebReadinessContract(source: string): void {
  assert.match(
    source,
    /\] or\s+\(\(keys \| sort\) == \[\s+"minimumRuntimeSchemaRevision",\s+"runtimeMaximumSchemaRevision",\s+"runtimeMinimumSchemaRevision",\s+"schemaRevision",\s+"sendingReleaseEnabled",\s+"status"/u,
  );
  assert.match(
    source,
    /\)\) or\s+\(\(keys \| sort\) == \[\s+"minimumRuntimeSchemaRevision",\s+"runtimeMaximumSchemaRevision",\s+"runtimeMinimumSchemaRevision",\s+"schemaRevision",\s+"sendingReleaseEnabled",\s+"slackClientApprovalEnabled",\s+"status"/u,
  );
  assert.match(source, /[.]sendingReleaseEnabled \| type == "boolean"/u);
  assert.match(source, /[.]slackClientApprovalEnabled \| type == "boolean"/u);
}

function assertExpectedSendingGateValues(source: string): void {
  assert.match(
    source,
    /EXPECTED_INSTANTLY_PROVIDER_EXECUTION_ENABLED: \$\{\{ vars[.]INSTANTLY_PROVIDER_EXECUTION_ENABLED \}\}/u,
  );
  assert.match(
    source,
    /--arg expected_instantly_provider_execution_enabled "\$\{EXPECTED_INSTANTLY_PROVIDER_EXECUTION_ENABLED\}"/u,
  );
  assert.match(
    source,
    /[.]instantlyProviderExecutionEnabled == \(\$expected_instantly_provider_execution_enabled == "1"\)/u,
  );
  assert.match(
    source,
    /EXPECTED_CONTACT_ENRICHMENT_ENABLED: \$\{\{ vars[.]CONTACT_ENRICHMENT_ENABLED \}\}/u,
  );
  assert.match(
    source,
    /EXPECTED_SENDING_RELEASE_ENABLED: \$\{\{ vars[.]SENDING_RELEASE_ENABLED \}\}/u,
  );
  assert.match(
    source,
    /EXPECTED_SND06_INACTIVE_CAMPAIGN_ENABLED: \$\{\{ vars[.]SND06_INACTIVE_CAMPAIGN_ENABLED \}\}/u,
  );
  assert.match(
    source,
    /--arg expected_contact_enrichment_enabled "\$\{EXPECTED_CONTACT_ENRICHMENT_ENABLED\}"/u,
  );
  assert.match(
    source,
    /--arg expected_sending_release_enabled "\$\{EXPECTED_SENDING_RELEASE_ENABLED\}"/u,
  );
  assert.match(
    source,
    /[.]contactEnrichmentEnabled == \(\$expected_contact_enrichment_enabled == "1"\)/u,
  );
  assert.match(
    source,
    /--arg expected_snd06_inactive_campaign_enabled "\$\{EXPECTED_SND06_INACTIVE_CAMPAIGN_ENABLED\}"/u,
  );
  assert.match(
    source,
    /[.]sendingReleaseEnabled == \(\$expected_sending_release_enabled == "1"\)/u,
  );
  assert.match(
    source,
    /[.]snd06InactiveCampaignEnabled == \(\$expected_snd06_inactive_campaign_enabled == "1"\)/u,
  );
  assert.match(
    source,
    /EXPECTED_SLACK_CLIENT_APPROVAL_ENABLED: \$\{\{ vars[.]SLACK_CLIENT_APPROVAL_ENABLED \}\}/u,
  );
  assert.match(
    source,
    /--arg expected_slack_client_approval_enabled "\$\{EXPECTED_SLACK_CLIENT_APPROVAL_ENABLED\}"/u,
  );
  assert.match(
    source,
    /[.]slackClientApprovalEnabled == \(\$expected_slack_client_approval_enabled == "1"\)/u,
  );
}

test("requires exact main CI and Database runs, preferring push over manual recovery", () => {
  const gate = step(
    "Verify exact main CI and Database results",
    "Capture canonical staging web deployment",
  );
  const query = gate.match(
    /--arg sha "\$\{GITHUB_SHA\}" '([\s\S]*?)' "\$runs_file" > \/dev\/null; then/u,
  )?.[1];
  assert.ok(query);
  const failureQuery = [
    ...gate.matchAll(
      /if jq --exit-status --arg sha "\$\{GITHUB_SHA\}" '([\s\S]*?)' "\$runs_file" > \/dev\/null; then/gu,
    ),
  ][1]?.[1];
  assert.ok(failureQuery);
  assert.match(
    gate,
    /gh api "repos\/\$\{GITHUB_REPOSITORY\}\/actions\/runs[^\n]*" > "\$runs_file"/u,
  );
  const sha = "a".repeat(42);
  const run = (name: string) => ({
    name,
    head_sha: sha,
    head_branch: "main",
    event: "push",
    status: "completed",
    conclusion: "success",
    created_at: "2026-09-06T00:00:00Z",
  });
  const cases = [
    { runs: [run("CI"), run("Database")], allowed: true, failed: false },
    { runs: [run("CI")], allowed: false, failed: false },
    {
      runs: [run("CI"), { ...run("Database"), conclusion: "failure" }],
      allowed: false,
      failed: true,
    },
    {
      runs: [
        run("CI"),
        { ...run("Database"), status: "in_progress", conclusion: null },
      ],
      allowed: false,
      failed: false,
    },
    {
      runs: [run("CI"), { ...run("Database"), head_sha: "b".repeat(42) }],
      allowed: false,
      failed: false,
    },
    {
      runs: [run("CI"), { ...run("Database"), event: "pull_request" }],
      allowed: false,
      failed: false,
    },
    {
      runs: [
        run("CI"),
        run("Database"),
        {
          ...run("Database"),
          created_at: "2026-09-06T01:00:00Z",
          conclusion: "failure",
        },
      ],
      allowed: false,
      failed: true,
    },
    {
      runs: [
        { ...run("CI"), event: "workflow_dispatch" },
        { ...run("Database"), event: "workflow_dispatch" },
      ],
      allowed: true,
      failed: false,
    },
    {
      runs: [
        { ...run("CI"), event: "workflow_dispatch" },
        {
          ...run("Database"),
          event: "workflow_dispatch",
          head_branch: "other",
        },
      ],
      allowed: false,
      failed: false,
    },
    {
      runs: [
        { ...run("CI"), event: "workflow_dispatch" },
        {
          ...run("Database"),
          event: "workflow_dispatch",
          conclusion: "failure",
        },
      ],
      allowed: false,
      failed: true,
    },
    {
      runs: [
        { ...run("CI"), event: "workflow_dispatch" },
        { ...run("Database"), event: "workflow_dispatch" },
        { ...run("Database"), status: "in_progress", conclusion: null },
      ],
      allowed: false,
      failed: false,
    },
    {
      runs: [
        { ...run("CI"), event: "workflow_dispatch" },
        { ...run("Database"), event: "workflow_dispatch" },
        { ...run("Database"), conclusion: "failure" },
      ],
      allowed: false,
      failed: true,
    },
    {
      runs: [
        run("CI"),
        run("Database"),
        {
          ...run("Database"),
          event: "workflow_dispatch",
          conclusion: "failure",
        },
      ],
      allowed: true,
      failed: false,
    },
  ];
  for (const entry of cases) {
    const result: SpawnSyncReturns<string> = spawnSync(
      "jq",
      ["--exit-status", "--arg", "sha", sha, query],
      {
        input: JSON.stringify({ workflow_runs: entry.runs }),
        encoding: "utf8",
        shell: false,
      },
    );
    assert.equal(result.status === 0, entry.allowed, result.stderr);
    const failure: SpawnSyncReturns<string> = spawnSync(
      "jq",
      ["--exit-status", "--arg", "sha", sha, failureQuery],
      {
        input: JSON.stringify({ workflow_runs: entry.runs }),
        encoding: "utf8",
        shell: false,
      },
    );
    assert.equal(failure.status === 0, entry.failed, failure.stderr);
  }
  assert.ok(
    workflow.indexOf("- name: Verify main checkout before preparation") <
      workflow.indexOf("- name: Preflight staging release configuration"),
  );
  assert.match(gate, /A required exact-main workflow failed/u);
  assert.ok(
    workflow.indexOf("- name: Build staging workflow candidate") <
      workflow.indexOf("- name: Verify exact main CI and Database results"),
  );
  assert.ok(
    workflow.indexOf("- name: Verify exact main CI and Database results") <
      workflow.indexOf("- name: Provision hosted database"),
  );
});

test("staging preparation waits for pending exact-main results and stops on terminal failure or API error", () => {
  const gate = step(
    "Verify exact main CI and Database results",
    "Capture canonical staging web deployment",
  );
  const source = gate.match(/        run: \|\n([\s\S]*)/u)?.[1];
  assert.ok(source);
  const script = source
    .split("\n")
    .map((line) => line.slice(10))
    .join("\n");
  const fixture = mkdtempSync(join(tmpdir(), "provena-staging-gate-"));
  try {
    writeFileSync(
      join(fixture, "gh"),
      '#!/bin/sh\nif [ "${CI_GH_FAIL:-}" = 1 ]; then exit 7; fi\nprintf \'%s\' "$CI_RUN_JSON"\n',
      { mode: 0o755 },
    );
    const sha = "a".repeat(40);
    const run = (name: string, status: string, conclusion: string | null) => ({
      name,
      head_sha: sha,
      head_branch: "main",
      event: "push",
      status,
      conclusion,
      created_at: "2026-09-25T00:00:00Z",
    });
    const execute = (runs: unknown[], failApi = false) =>
      spawnSync("bash", ["-c", `set -euo pipefail\n${script}`], {
        encoding: "utf8",
        env: {
          PATH: `${fixture}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin`,
          GITHUB_REPOSITORY: "example/provena",
          GITHUB_SHA: sha,
          RUNNER_TEMP: fixture,
          CI_GH_FAIL: failApi ? "1" : "0",
          CI_RUN_JSON: JSON.stringify({ workflow_runs: runs }),
        },
      });
    assert.equal(
      execute([
        run("CI", "completed", "success"),
        run("Database", "completed", "success"),
      ]).status,
      0,
    );
    assert.notEqual(
      execute([
        run("CI", "completed", "success"),
        run("Database", "completed", "failure"),
      ]).status,
      0,
    );
    assert.notEqual(execute([], true).status, 0);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test("uses curl-compatible long option arguments", () => {
  assert.doesNotMatch(workflow, /--(?:data|header)=/u);
});

test("keeps Vercel auth out of forwarded curl arguments", () => {
  const commands = vercelCurlCommands();
  assert.equal(commands.length, 14);
  for (const command of commands) {
    assert.match(command, /--deployment "[^"]+" \\/u);
    assert.match(command, /\n\s+-- \\/u);
    assert.doesNotMatch(command, /--token/u);
  }
});

test("authenticates cloud Inngest registry probes", () => {
  const candidate = step(
    "Check staging workflow candidate",
    "Record staging workflow candidate identity",
  );
  const canonical = step(
    "Check canonical staging workflow",
    "Sync and verify staging workflow registry",
  );
  assertSignedRegistryProbe(candidate);
  assertSignedRegistryProbe(canonical);
  assert.match(candidate, /[.]function_count == 132/u);
  assert.match(canonical, /[.]function_count == 132/u);
  assert.doesNotMatch(
    step(
      "Preflight serving workflow deployment compatibility",
      "Provision hosted database",
    ),
    /X-Inngest-Signature/u,
  );
  assert.equal(
    workflow.match(/create-inngest-get-signature[.]ts/gu)?.length,
    2,
  );
  assert.equal(workflow.match(/X-Inngest-Signature/gu)?.length, 2);
  assert.doesNotMatch(
    workflow,
    /create-inngest-get-signature[.]ts\s+"\$\{INNGEST_SIGNING_KEY\}"/u,
  );
});

test("keeps one protected staging release boundary for manual and batched releases", () => {
  assert.match(workflow, /workflow_dispatch:/u);
  assert.match(workflow, /environment: staging/u);
  assert.match(workflow, /group: release-lane/u);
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

test("checks web and workflow runtimes against their own schema floors", () => {
  const schema = step(
    "Read checked schema contract",
    "Build staging web candidate",
  );
  assert.match(schema, /webRuntimeMinimum: WEB_MIN_SCHEMA_REVISION/u);
  assert.match(schema, /workerRuntimeMinimum: WORKER_MIN_SCHEMA_REVISION/u);
  assert.match(schema, /web_runtime_minimum=.*[.]webRuntimeMinimum/u);
  assert.match(schema, /worker_runtime_minimum=.*[.]workerRuntimeMinimum/u);
  assert.doesNotMatch(schema, /echo "runtime_minimum=/u);

  for (const [name, nextName] of [
    [
      "Check staging workflow candidate",
      "Record staging workflow candidate identity",
    ],
    [
      "Check canonical staging workflow",
      "Sync and verify staging workflow registry",
    ],
  ] as const) {
    assert.match(
      step(name, nextName),
      /TARGET_RUNTIME_MINIMUM: \$\{\{ steps[.]schema[.]outputs[.]worker_runtime_minimum \}\}/u,
    );
  }

  for (const [name, nextName] of [
    [
      "Check staging web candidate readiness",
      "Record staging web candidate identity",
    ],
    ["Check canonical staging web readiness", "Record deployment evidence"],
  ] as const) {
    assert.match(
      step(name, nextName),
      /TARGET_RUNTIME_MINIMUM: \$\{\{ steps[.]schema[.]outputs[.]web_runtime_minimum \}\}/u,
    );
  }

  assert.doesNotMatch(workflow, /steps[.]schema[.]outputs[.]runtime_minimum/u);
});

test("checks the workflow-only readiness gates across a compatible cutover", () => {
  const preflight = step(
    "Preflight serving workflow deployment compatibility",
    "Provision hosted database",
  );
  const afterMigration = step(
    "Recheck serving workflow deployment after migration",
    "Deploy staging workflow candidate",
  );

  for (const source of [preflight, afterMigration]) {
    assert.match(source, /\] or\s+\(\(keys \| sort\) == \[/u);
    assertCurrentWorkflowReadinessContract(source);
  }

  for (const [name, nextName] of [
    [
      "Check staging workflow candidate",
      "Record staging workflow candidate identity",
    ],
    [
      "Check canonical staging workflow",
      "Sync and verify staging workflow registry",
    ],
  ] as const) {
    const source = step(name, nextName);
    assert.doesNotMatch(source, /\] or\s+\(\(keys \| sort\) == \[/u);
    assertCurrentWorkflowReadinessContract(source);
    assertExpectedSendingGateValues(source);
  }

  for (const [name, nextName] of [
    [
      "Check staging web candidate readiness",
      "Record staging web candidate identity",
    ],
    ["Check canonical staging web readiness", "Record deployment evidence"],
  ] as const) {
    assert.doesNotMatch(
      step(name, nextName),
      /contactEnrichmentEnabled|instantlyProviderExecutionEnabled|snd06InactiveCampaignEnabled/u,
    );
  }
});

test("accepts the web sending gate across a compatible cutover", () => {
  const preflight = step(
    "Preflight serving web deployment compatibility",
    "Preflight serving workflow deployment compatibility",
  );
  const afterMigration = step(
    "Recheck serving web deployment after migration",
    "Recheck serving workflow deployment after migration",
  );

  for (const source of [preflight, afterMigration]) {
    assertCompatibleWebReadinessContract(source);
  }
});

test("withholds both Instantly credentials unless provider execution is enabled", () => {
  for (const [name, nextName] of [
    [
      "Preflight staging release configuration",
      "Preflight staging Inngest API",
    ],
    ["Deploy staging workflow candidate", "Check staging workflow candidate"],
  ] as const) {
    const source = step(name, nextName);
    assert.match(
      source,
      /INSTANTLY_API_KEY: \$\{\{ vars[.]INSTANTLY_PROVIDER_EXECUTION_ENABLED == '1' && secrets[.]INSTANTLY_API_KEY \|\| '' \}\}/u,
    );
    assert.match(
      source,
      /INSTANTLY_WEBHOOK_SECRET: \$\{\{ vars[.]INSTANTLY_PROVIDER_EXECUTION_ENABLED == '1' && secrets[.]INSTANTLY_WEBHOOK_SECRET \|\| '' \}\}/u,
    );
  }
});

test("withholds both Slack secrets unless client approval is enabled", () => {
  for (const [name, nextName, expectsSigningSecret] of [
    [
      "Preflight staging release configuration",
      "Preflight staging Inngest API",
      true,
    ],
    [
      "Deploy staging workflow candidate",
      "Check staging workflow candidate",
      true,
    ],
    [
      "Deploy staging web candidate",
      "Check staging web candidate liveness",
      true,
    ],
  ] as const) {
    const source = step(name, nextName);
    assert.match(
      source,
      /SLACK_CLIENT_APPROVAL_ENABLED: \$\{\{ vars[.]SLACK_CLIENT_APPROVAL_ENABLED \}\}/u,
    );
    // Workflows also needs the token for the internal interested-reply and
    // booking alerts, which are not client approval; web never does.
    if (name.startsWith("Deploy staging web")) {
      assert.match(
        source,
        /SLACK_BOT_TOKEN: \$\{\{ vars[.]SLACK_CLIENT_APPROVAL_ENABLED == '1' && secrets[.]SLACK_BOT_TOKEN \|\| '' \}\}/u,
      );
      assert.doesNotMatch(source, /SLACK_INTERESTED_REPLY_CHANNEL_ID/u);
      assert.doesNotMatch(source, /SLACK_BOOKING_ALERT_CHANNEL_ID/u);
      assert.doesNotMatch(source, /SLACK_SEARCH_REQUEST_CHANNEL_ID/u);
    } else {
      assert.match(
        source,
        /SLACK_BOT_TOKEN: \$\{\{ \(vars[.]SLACK_CLIENT_APPROVAL_ENABLED == '1' \|\| vars[.]SLACK_INTERESTED_REPLY_CHANNEL_ID != '' \|\| vars[.]SLACK_BOOKING_ALERT_CHANNEL_ID != '' \|\| vars[.]SLACK_SEARCH_REQUEST_CHANNEL_ID != ''\) && secrets[.]SLACK_BOT_TOKEN \|\| '' \}\}/u,
      );
      assert.match(
        source,
        /SLACK_INTERESTED_REPLY_CHANNEL_ID: \$\{\{ vars[.]SLACK_INTERESTED_REPLY_CHANNEL_ID \}\}/u,
      );
    }
    if (expectsSigningSecret) {
      assert.match(
        source,
        /SLACK_SIGNING_SECRET: \$\{\{ vars[.]SLACK_CLIENT_APPROVAL_ENABLED == '1' && secrets[.]SLACK_SIGNING_SECRET \|\| '' \}\}/u,
      );
    } else {
      assert.doesNotMatch(source, /SLACK_SIGNING_SECRET/u);
    }
  }
});

test("passes the three core Slack members only to gated workflows", () => {
  for (const [name, nextName] of [
    [
      "Preflight staging release configuration",
      "Preflight staging Inngest API",
    ],
    ["Deploy staging workflow candidate", "Check staging workflow candidate"],
  ] as const) {
    assert.match(
      step(name, nextName),
      /SLACK_CORE_MEMBER_USER_IDS: \$\{\{ vars[.]SLACK_CLIENT_APPROVAL_ENABLED == '1' && vars[.]SLACK_CORE_MEMBER_USER_IDS \|\| '' \}\}/u,
    );
  }
  assert.match(
    step(
      "Deploy staging workflow candidate",
      "Check staging workflow candidate",
    ),
    /--env="SLACK_CORE_MEMBER_USER_IDS=\$\{SLACK_CORE_MEMBER_USER_IDS\}"/u,
  );
  assert.doesNotMatch(
    step(
      "Deploy staging web candidate",
      "Check staging web candidate liveness",
    ),
    /SLACK_CORE_MEMBER_USER_IDS/u,
  );
});

test("migrates once before cutting over workflows and then web", () => {
  const orderedSteps = [
    "Preflight staging release configuration",
    "Preflight staging Inngest API",
    "Build staging web candidate",
    "Retain staging web candidate",
    "Build staging workflow candidate",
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
    workflow.match(/pnpm db:hosted:provision -- staging\n/gu)?.length,
    1,
  );
  const provision = step(
    "Provision hosted database",
    "Recheck serving web deployment after migration",
  );
  assert.match(
    provision,
    /if \[\[ "\$\{EMPTY_STAGING_UPGRADE\}" == "true" \]\]; then\n\s+pnpm db:hosted:provision -- staging --apply-empty-staging-upgrade\n\s+elif \[\[ "\$\{LINKEDIN_STAGING_BRIDGE\}" == "true" \]\]; then\n[\s\S]+?verifyStagingMaintenance[\s\S]+?\n\s+pnpm db:hosted:provision -- staging --apply-\$\{REVIEWED_BRIDGE_MODE\}-bridge\n\s+elif \[\[ "\$\{SLACK_CONTRACT_BRIDGE\}" == "true" \]\]; then\n\s+pnpm db:hosted:provision -- staging --apply-slack-contract-bridge\n\s+elif \[\[ "\$\{SCOPED_SENDING_CONTRACT_BRIDGE\}" == "true" \]\]; then\n\s+pnpm db:hosted:provision -- staging --apply-scoped-sending-contract-bridge\n\s+elif \[\[ "\$\{STAGING_CONTRACT_BRIDGE\}" == "true" \]\]; then\n\s+pnpm db:hosted:provision -- staging --apply-staging-contract-bridge\n\s+else\n\s+pnpm db:hosted:provision -- staging\n\s+fi/u,
  );
});

test("requires closed Auth and an empty database before the staging contract exception", () => {
  assert.match(
    workflow,
    /empty_staging_contract_upgrade:[\s\S]*?default: false\n\s+type: boolean/u,
  );
  const preflight = step(
    "Verify empty staging contract upgrade",
    "Preflight serving web deployment compatibility",
  );
  assert.match(
    preflight,
    /if: \$\{\{ inputs[.]empty_staging_contract_upgrade \}\}/u,
  );
  assert.match(preflight, /test "\$\{GITHUB_REF\}" = "refs\/heads\/main"/u);
  assert.match(preflight, /test "\$\{BOOTSTRAP_FOUNDATION\}" = "false"/u);
  for (const key of ["google", "email", "phone", "anonymous_users"]) {
    assert.ok(preflight.includes(`.external_${key}_enabled == false`));
  }
  assert.match(preflight, /[.]hook_before_user_created_enabled == true/u);
  assert.match(preflight, /all\([.] == false\)/u);
  assert.match(
    preflight,
    /pnpm db:hosted:provision -- staging --verify-empty-staging-upgrade/u,
  );
  assert.doesNotMatch(preflight, /--apply-empty-staging-upgrade/u);
  assert.ok(
    workflow.indexOf("- name: Verify empty staging contract upgrade") <
      workflow.indexOf("- name: Provision hosted database"),
  );
  for (const name of [
    "Preflight serving web deployment compatibility",
    "Preflight serving workflow deployment compatibility",
    "Recheck serving web deployment after migration",
    "Recheck serving workflow deployment after migration",
  ]) {
    assert.ok(
      workflow.includes(
        `- name: ${name}\n        if: \${{ !inputs.empty_staging_contract_upgrade }}`,
      ),
    );
  }
  assert.match(
    workflow,
    /failure\(\) && !inputs[.]empty_staging_contract_upgrade && steps[.]serving[.]outputs[.]web_id/u,
  );
  const recovery = step(
    "Record empty staging upgrade recovery",
    "Restore canonical deployments after failure",
  );
  assert.match(recovery, /requires forward recovery/u);
  assert.doesNotMatch(recovery, /vercel.*rollback/u);
});

test("bridges the exact non-empty staging contract with database-independent deployments", () => {
  assert.match(
    workflow,
    /staging_contract_bridge:[\s\S]*?default: false\n\s+type: boolean/u,
  );
  const bridge = step(
    "Prepare reviewed staging contract bridge",
    "Select staging serving deployments",
  );
  assert.match(
    bridge,
    /if: \$\{\{ inputs[.]staging_contract_bridge \|\| inputs[.]scoped_sending_contract_bridge \|\| inputs[.]slack_contract_bridge \|\| \(inputs[.]linkedin_staging_bridge \|\| inputs[.]runtime_staging_bridge\) \}\}/u,
  );
  assert.match(bridge, /test "\$\{BOOTSTRAP_FOUNDATION\}" = "false"/u);
  assert.match(bridge, /test "\$\{EMPTY_STAGING_UPGRADE\}" = "false"/u);
  assert.match(bridge, /TARGET_SCHEMA_HEAD.*20260915070000/su);
  assert.match(bridge, /TARGET_SCHEMA_MINIMUM_RUNTIME.*20260908022000/su);
  assert.match(
    bridge,
    /pnpm db:hosted:provision -- staging --verify-staging-contract-bridge/u,
  );
  assert.match(bridge, /[.]schemaRevision == "20260906070000"/u);
  assert.match(bridge, /[.]minimumRuntimeSchemaRevision == "20260904200000"/u);
  assert.match(bridge, /[.]schemaRevision == \$head/u);
  assert.match(bridge, /[.]runtimeMinimumSchemaRevision == \$runtime_minimum/u);
  assert.match(bridge, /[.]meta[.]githubCommitRef == "main"/u);
  assert.match(bridge, /518f431f34a632f41f5bb0c6bcaf91e47f31263f/u);
  assert.match(bridge, /all\([.] == false\)/u);
  assert.equal(
    bridge.match(/vercel@\$\{VERCEL_CLI_VERSION\} promote/gu)?.length,
    2,
  );
  assert.match(bridge, /VERCEL_WEB_BOOTSTRAP_DEPLOYMENT_ID/u);
  assert.match(bridge, /VERCEL_WORKFLOWS_BOOTSTRAP_DEPLOYMENT_ID/u);
  assert.match(bridge, /[.]id == \$bridge_id and [.]readyState == "READY"/u);

  const selection = step(
    "Select staging serving deployments",
    "Verify empty staging contract upgrade",
  );
  assert.match(
    selection,
    /CONTRACT_BRIDGE: \$\{\{ inputs[.]staging_contract_bridge \|\| inputs[.]scoped_sending_contract_bridge \|\| inputs[.]slack_contract_bridge \|\| \(inputs[.]linkedin_staging_bridge \|\| inputs[.]runtime_staging_bridge\) \}\}/u,
  );
  assert.match(selection, /web_id=\$\{BRIDGE_WEB_ID\}/u);
  assert.match(selection, /workflow_id=\$\{BRIDGE_WORKFLOW_ID\}/u);

  for (const source of [
    step(
      "Preflight serving web deployment compatibility",
      "Preflight serving workflow deployment compatibility",
    ),
    step(
      "Preflight serving workflow deployment compatibility",
      "Provision hosted database",
    ),
  ]) {
    assert.match(
      source,
      /BOOTSTRAP_FOUNDATION: \$\{\{ inputs[.]bootstrap_foundation \|\| inputs[.]staging_contract_bridge \|\| inputs[.]scoped_sending_contract_bridge \|\| inputs[.]slack_contract_bridge \|\| \(inputs[.]linkedin_staging_bridge \|\| inputs[.]runtime_staging_bridge\) \}\}/u,
    );
  }

  const recovery = step(
    "Record staging contract bridge recovery",
    "Restore canonical deployments after failure",
  );
  assert.match(recovery, /requires forward recovery/u);
  assert.match(recovery, /Preserve every hosted row and applied migration/u);
});

test("blank-subject staging bridge requires prepared maintenance aliases and closed gates", () => {
  assert.match(
    workflow,
    /slack_contract_bridge:[\s\S]*?default: false\n\s+type: boolean/u,
  );
  const bridge = step(
    "Prepare reviewed staging contract bridge",
    "Select staging serving deployments",
  );
  for (const source of [
    'test "${TARGET_SCHEMA_HEAD}" = "20261102070056"',
    'test "${TARGET_SCHEMA_MINIMUM_RUNTIME}" = "20261101021046"',
    'test "${SLACK_CLIENT_APPROVAL_ENABLED}" != "1"',
    "pnpm db:hosted:provision -- staging --verify-slack-contract-bridge",
    'test "${PREVIOUS_WEB_DEPLOYMENT_ID}" = "${VERCEL_WEB_BOOTSTRAP_DEPLOYMENT_ID}"',
    'test "${PREVIOUS_WORKFLOW_DEPLOYMENT_ID}" = "${VERCEL_WORKFLOWS_BOOTSTRAP_DEPLOYMENT_ID}"',
  ])
    assert.ok(
      bridge.includes(source),
      `missing blank-subject boundary: ${source}`,
    );
  assert.match(bridge, /[.]data[.]isArchived == true/u);
  assert.match(bridge, /all\([.] == false\)/u);
  assert.match(
    step(
      "Provision hosted database",
      "Recheck serving web deployment after migration",
    ),
    /pnpm db:hosted:provision -- staging --apply-slack-contract-bridge/u,
  );
  assert.match(
    workflow,
    /failure\(\) && \(inputs[.]staging_contract_bridge \|\| inputs[.]scoped_sending_contract_bridge \|\| inputs[.]slack_contract_bridge \|\| \(inputs[.]linkedin_staging_bridge \|\| inputs[.]runtime_staging_bridge\)\)/u,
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
    "AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED",
    "CALCOM_OAUTH_CLIENT_ID",
    "CALCOM_OAUTH_CLIENT_SECRET",
    "CALCOM_TOKEN_ENCRYPTION_KEY",
    "CALENDLY_OAUTH_CLIENT_ID",
    "CALENDLY_OAUTH_CLIENT_SECRET",
    "CALENDLY_TOKEN_ENCRYPTION_KEY",
    "CONTACT_ENRICHMENT_ENABLED",
    "CRUSTDATA_API_KEY",
    "EXA_API_KEY",
    "GOOGLE_CALENDAR_OAUTH_CLIENT_ID",
    "GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET",
    "GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY",
    "HEALTHCHECK_TOKEN",
    "HEYREACH_API_KEY",
    "HEYREACH_CONNECTION_ENABLED",
    "HEYREACH_CONTROLS_ENABLED",
    "HEYREACH_DELIVERY_ENABLED",
    "HEYREACH_INBOX_ENABLED",
    "HEYREACH_MANUAL_REPLY_ENABLED",
    "HEYREACH_PREPARATION_ENABLED",
    "HEYREACH_WORKSPACE_ID",
    "INNGEST_EVENT_KEY",
    "INNGEST_SIGNING_KEY",
    "INNGEST_SIGNING_KEY_FALLBACK",
    "INSTANTLY_API_KEY",
    "INSTANTLY_PROVIDER_EXECUTION_ENABLED",
    "INSTANTLY_WEBHOOK_SECRET",
    "INTERNAL_SERVICE_TOKEN",
    "LOG_LEVEL",
    "MARKET_REFRESH_ENABLED",
    "MCP_CONNECT_ENABLED",
    "MCP_OAUTH_REDIRECT_ALLOWLIST",
    "MCP_PUBLIC_ORIGIN",
    "OPENAI_API_KEY",
    "OTEL_EXPORTER_OTLP_HEADERS",
    "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
    "OTEL_SERVICE_NAME",
    "SENDING_AUTHORITY_POLICY",
    "SENDING_RELEASE_ENABLED",
    "SENDING_SCOPED_GRANT_ID",
    "SENTRY_DSN",
    "SLACK_BOOKING_ALERT_CHANNEL_ID",
    "SLACK_BOT_TOKEN",
    "SLACK_CLIENT_APPROVAL_ENABLED",
    "SLACK_CORE_MEMBER_USER_IDS",
    "SLACK_INTERESTED_REPLY_CHANNEL_ID",
    "SLACK_SEARCH_REQUEST_CHANNEL_ID",
    "SLACK_SIGNING_SECRET",
    "SND06_INACTIVE_CAMPAIGN_ENABLED",
    "TALENT_INTELLIGENCE_ENABLED",
    "TRIAGE_CLASSIFIER_ENABLED",
    "TRIAGE_REPLY_DRILL_EXPIRES_AT",
    "TRIAGE_REPLY_DRILL_SEND_ID",
    "TRIAGE_REPLY_SEND_ENABLED",
    "WORKER_DATABASE_URL",
    "WORKFLOWS_ORIGIN",
  ]);
  assert.match(
    deployment,
    /CONTACT_ENRICHMENT_ENABLED: \$\{\{ vars[.]CONTACT_ENRICHMENT_ENABLED \}\}/u,
  );
  assert.doesNotMatch(
    deployment,
    /CONTACT_ENRICHMENT_ENABLED: \$\{\{ secrets[.]/u,
  );
  assert.match(
    deployment,
    /MARKET_REFRESH_ENABLED: \$\{\{ vars[.]MARKET_REFRESH_ENABLED \}\}/u,
  );
  assert.doesNotMatch(deployment, /MARKET_REFRESH_ENABLED: \$\{\{ secrets[.]/u);
  for (const gateName of [
    "MCP_CONNECT_ENABLED",
    "MCP_OAUTH_REDIRECT_ALLOWLIST",
    "MCP_PUBLIC_ORIGIN",
  ]) {
    assert.match(
      deployment,
      new RegExp(`${gateName}: \\$\\{\\{ vars[.]${gateName} \\}\\}`, "u"),
    );
    assert.doesNotMatch(
      deployment,
      new RegExp(`${gateName}: \\$\\{\\{ secrets[.]`, "u"),
    );
  }
  assert.match(
    deployment,
    /TALENT_INTELLIGENCE_ENABLED: \$\{\{ vars[.]TALENT_INTELLIGENCE_ENABLED \}\}/u,
  );
  assert.doesNotMatch(
    deployment,
    /TALENT_INTELLIGENCE_ENABLED: \$\{\{ secrets[.]/u,
  );
  assert.match(
    deployment,
    /VERCEL_WORKFLOWS_ORIGIN: \$\{\{ vars[.]VERCEL_WORKFLOWS_ORIGIN \}\}/u,
  );
  assert.match(
    deployment,
    /--env="WORKFLOWS_ORIGIN=\$\{VERCEL_WORKFLOWS_ORIGIN%\/\}"/u,
  );
  assert.match(
    deployment,
    /SENTRY_DSN: \$\{\{ secrets[.]SENTRY_WORKFLOWS_DSN \}\}/u,
  );
  assert.match(
    deployment,
    /OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: \$\{\{ vars[.]SENTRY_WORKFLOWS_OTLP_TRACES_ENDPOINT \}\}/u,
  );
  assert.match(
    deployment,
    /OTEL_EXPORTER_OTLP_HEADERS: \$\{\{ secrets[.]SENTRY_WORKFLOWS_OTLP_HEADERS \}\}/u,
  );
  assert.doesNotMatch(deployment, /SENTRY_WEB_(?:DSN|OTLP)/u);
  assert.match(
    deployment,
    /OPENAI_API_KEY: \$\{\{ secrets[.]OPENAI_API_KEY \}\}/u,
  );
  assert.match(
    deployment,
    /CRUSTDATA_API_KEY: \$\{\{ secrets[.]CRUSTDATA_API_KEY \}\}/u,
  );
  assert.match(deployment, /EXA_API_KEY: \$\{\{ secrets[.]EXA_API_KEY \}\}/u);
  assert.equal(
    workflow.match(/EXA_API_KEY/gu)?.length,
    workflow.match(/CRUSTDATA_API_KEY/gu)?.length,
    "Exa is passed in exactly the places Crust is",
  );
  assert.match(
    deployment,
    /SND06_INACTIVE_CAMPAIGN_ENABLED: \$\{\{ vars[.]SND06_INACTIVE_CAMPAIGN_ENABLED \}\}/u,
  );
  assert.doesNotMatch(
    deployment,
    /SND06_INACTIVE_CAMPAIGN_ENABLED: \$\{\{ secrets[.]/u,
  );
  assert.doesNotMatch(
    deployment,
    /--env="(?:DIRECT_URL|INNGEST_API_KEY|SENTRY_AUTH_TOKEN|SENTRY_ORG|SENTRY_PROJECT|VERCEL_TOKEN|WEB_DATABASE_URL)=/u,
  );
});

test("builds and deploys the complete generic web runtime projection", () => {
  const build = step(
    "Build staging web candidate",
    "Retain staging web candidate",
  );
  assert.match(build, /NEXT_PUBLIC_APP_ENV: staging/u);
  assert.match(
    build,
    /NEXT_PUBLIC_SENTRY_DSN: \$\{\{ secrets[.]SENTRY_WEB_DSN \}\}/u,
  );
  assert.match(build, /NEXT_PUBLIC_SUPABASE_URL: \$\{\{/u);
  assert.match(build, /NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: \$\{\{/u);
  assert.match(
    build,
    /SENTRY_AUTH_TOKEN: \$\{\{ secrets[.]SENTRY_AUTH_TOKEN \}\}/u,
  );
  assert.match(build, /SENTRY_ORG: \$\{\{ vars[.]SENTRY_ORG \}\}/u);
  assert.match(build, /SENTRY_PROJECT: \$\{\{ vars[.]SENTRY_WEB_PROJECT \}\}/u);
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
    "AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED",
    "CALCOM_OAUTH_CLIENT_ID",
    "CALCOM_OAUTH_CLIENT_SECRET",
    "CALCOM_TOKEN_ENCRYPTION_KEY",
    "CALENDLY_OAUTH_CLIENT_ID",
    "CALENDLY_OAUTH_CLIENT_SECRET",
    "CALENDLY_TOKEN_ENCRYPTION_KEY",
    "DATABASE_URL",
    "EXA_SEARCH_AVAILABLE",
    "GOOGLE_CALENDAR_OAUTH_CLIENT_ID",
    "GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET",
    "GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY",
    "HEALTHCHECK_TOKEN",
    "HEYREACH_API_KEY",
    "HEYREACH_CONNECTION_ENABLED",
    "HEYREACH_MANUAL_REPLY_ENABLED",
    "HEYREACH_WORKSPACE_ID",
    "INNGEST_EVENT_KEY",
    "INTERNAL_SERVICE_TOKEN",
    "LOG_LEVEL",
    "MCP_PUBLIC_ORIGIN",
    "NEXT_PUBLIC_APP_ENV",
    "NEXT_PUBLIC_SENTRY_DSN",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "NEXT_PUBLIC_SUPABASE_URL",
    "OPENAI_API_KEY",
    "OTEL_EXPORTER_OTLP_HEADERS",
    "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
    "OTEL_SERVICE_NAME",
    "SENDING_RELEASE_ENABLED",
    "SENTRY_DSN",
    "SLACK_BOT_TOKEN",
    "SLACK_CLIENT_APPROVAL_ENABLED",
    "SLACK_SIGNING_SECRET",
    "TRIAGE_CLASSIFIER_ENABLED",
    "TRIAGE_INBOX_ENABLED",
    "TRIAGE_REPLY_SEND_ENABLED",
    "WORKFLOWS_INTERNAL_BASE_URL",
    "WORKFLOWS_ORIGIN",
  ]);
  assert.match(deployment, /SENTRY_DSN: \$\{\{ secrets[.]SENTRY_WEB_DSN \}\}/u);
  assert.match(
    deployment,
    /OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: \$\{\{ vars[.]SENTRY_WEB_OTLP_TRACES_ENDPOINT \}\}/u,
  );
  assert.match(
    deployment,
    /OTEL_EXPORTER_OTLP_HEADERS: \$\{\{ secrets[.]SENTRY_WEB_OTLP_HEADERS \}\}/u,
  );
  assert.doesNotMatch(deployment, /SENTRY_WORKFLOWS_(?:DSN|OTLP)/u);
  // Web calls a model for the agent chat turn only; the prompt row stays
  // inactive until an environment activates it.
  assert.match(
    deployment,
    /OPENAI_API_KEY: \$\{\{ secrets[.]OPENAI_API_KEY \}\}/u,
  );
  for (const gate of [
    "EXA_SEARCH_AVAILABLE",
    "TRIAGE_INBOX_ENABLED",
    "TRIAGE_CLASSIFIER_ENABLED",
    "TRIAGE_REPLY_SEND_ENABLED",
    "SLACK_CLIENT_APPROVAL_ENABLED",
    "AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED",
  ]) {
    assert.match(
      deployment,
      new RegExp(`${gate}: \\$\\{\\{ vars[.]${gate} \\}\\}`, "u"),
    );
  }
  assert.match(
    deployment,
    /SENDING_RELEASE_ENABLED: \$\{\{ vars[.]SENDING_RELEASE_ENABLED \}\}/u,
  );
  assert.doesNotMatch(
    deployment,
    /--env="(?:DIRECT_URL|INNGEST_API_KEY|SENTRY_AUTH_TOKEN|SENTRY_ORG|SENTRY_PROJECT|VERCEL_TOKEN|WORKER_DATABASE_URL)=/u,
  );
});

test("verifies the resolved web sending gate before and after cutover", () => {
  for (const readiness of [
    step(
      "Check staging web candidate readiness",
      "Record staging web candidate identity",
    ),
    step("Check canonical staging web readiness", "Record deployment evidence"),
  ]) {
    assert.match(
      readiness,
      /EXPECTED_SENDING_RELEASE_ENABLED: \$\{\{ vars[.]SENDING_RELEASE_ENABLED \}\}/u,
    );
    assert.match(
      readiness,
      /--arg expected_sending_release_enabled "\$\{EXPECTED_SENDING_RELEASE_ENABLED\}"/u,
    );
    assert.match(readiness, /"sendingReleaseEnabled"/u);
    assert.match(
      readiness,
      /[.]sendingReleaseEnabled == \(\$expected_sending_release_enabled == "1"\)/u,
    );
  }
});

test("builds workflow source maps without exposing release credentials", () => {
  const build = step(
    "Build staging workflow candidate",
    "Verify exact main CI and Database results",
  );
  assert.match(
    build,
    /SENTRY_AUTH_TOKEN: \$\{\{ secrets[.]SENTRY_AUTH_TOKEN \}\}/u,
  );
  assert.match(build, /SENTRY_ORG: \$\{\{ vars[.]SENTRY_ORG \}\}/u);
  assert.match(
    build,
    /SENTRY_PROJECT: \$\{\{ vars[.]SENTRY_WORKFLOWS_PROJECT \}\}/u,
  );

  for (const [name, nextName] of [
    ["Deploy staging workflow candidate", "Check staging workflow candidate"],
    ["Deploy staging web candidate", "Check staging web candidate liveness"],
  ] as const) {
    const deployment = step(name, nextName);
    assert.doesNotMatch(
      deployment,
      /--env="(?:SENTRY_AUTH_TOKEN|SENTRY_ORG|SENTRY_PROJECT)=/u,
    );
  }
});

test("syncs the exact neutral registry and runs its hosted canary", () => {
  const sync = step(
    "Sync and verify staging workflow registry",
    "Run hosted infrastructure canary",
  );
  assert.match(sync, /INNGEST_API_KEY: \$\{\{ secrets[.]INNGEST_API_KEY \}\}/u);
  assert.match(sync, /test "\$\{INNGEST_ENVIRONMENT\}" = "staging"/u);
  assert.doesNotMatch(workflow, /X-Inngest-Env/u);
  assert.match(sync, /v2\/apps\/provena-workflows\/syncs/u);
  assert.match(sync, /\.data[.]functionCount == 132/u);
  assert.match(sync, /\([.]data[.]isArchived \/\/ false\) == false/u);
  assert.match(
    sync,
    /read-inngest-functions\.sh provena-workflows "\$\{functions_file\}"/u,
  );
  assert.doesNotMatch(sync, /functions\?limit=/u);
  assert.match(sync, /\([.]data \| length\) == 132/u);
  assert.match(sync, /app_verified=false/u);
  assert.match(sync, /test "\$\{app_verified\}" = true/u);
  assert.match(sync, /functions_verified=false/u);
  assert.match(sync, /test "\$\{functions_verified\}" = true/u);
  assert.match(sync, /"execute-provider-command-v1-failure"/u);
  assert.match(sync, /all\([.]data\[\]; [.]slug == [.]id\)/u);
  assert.match(
    sync,
    /all\([.]data\[\]; \([.]isArchived \/\/ false\) == false\)/u,
  );
  assert.match(
    sync,
    /all\([.]data\[\]; \([.]isPaused \/\/ false\) == false\)/u,
  );
  const expectedFunctionIds = sync.match(
    /\(\[[.]data\[\][.]id\] \| sort\) == \[([\s\S]*?)\n\s+\] and/u,
  )?.[1];
  assert.ok(expectedFunctionIds);
  assert.equal(expectedFunctionIds.match(/^\s+"/gmu)?.length, 132);
  assert.match(
    sync,
    /\(\[[.]data\[\][.]id\] \| sort\) == \[\s*"accept-reply-v1",\s*"accept-reply-v1-failure",\s*"admit-linkedin-candidates-v1",\s*"advance-autonomous-sourcing-personas-v1",\s*"advance-autonomous-sourcing-v1",\s*"backfill-market-headcount-v1",\s*"backfill-market-headcount-v1-failure",\s*"build-autonomous-sourcing-target-list-v1",\s*"build-autonomous-sourcing-target-list-v1-failure",\s*"build-context-brain-v1",\s*"build-context-brain-v1-failure",\s*"check-slack-channels-v1",\s*"classify-reply-v1",\s*"classify-reply-v1-failure",\s*"compute-tenure-baselines-v1",\s*"confirm-autonomous-sourcing-target-company-v1",\s*"confirm-autonomous-sourcing-target-company-v1-failure",\s*"connect-client-mailboxes-v1",\s*"deliver-linkedin-actions-v1",\s*"derive-person-career-facts-v1",\s*"dispatch-a2-outbox-v1",\s*"dispatch-a3-company-brain-outbox-v1",\s*"dispatch-outbox-v1",\s*"draft-campaign-copy-v1",\s*"draft-campaign-copy-v1-failure",\s*"draw-sourcing-label-samples-v1",\s*"enqueue-due-company-brain-refreshes-v1",\s*"enqueue-market-data-refresh-v1",\s*"enqueue-market-news-research-v1",\s*"enrich-campaign-member-v1",\s*"enrich-campaign-member-v1-failure",\s*"enrich-publication-v1",\s*"enrol-autonomous-sourcing-roles-v1",\s*"estimate-candidate-compensation-v1",\s*"estimate-candidate-compensation-v1-failure",\s*"evaluate-sourcing-run-v1",\s*"evaluate-sourcing-run-v1-failure",\s*"execute-provider-command-v1",\s*"execute-provider-command-v1-failure",\s*"execute-sourcing-run-v1",\s*"execute-sourcing-run-v1-failure",\s*"execute-sourcing-scan-v1",\s*"execute-sourcing-scan-v1-failure",\s*"extract-context-item-v1",\s*"extract-context-item-v1-failure",\s*"generate-company-brain-v1",\s*"generate-company-brain-v1-failure",\s*"generate-message-draft-v1",\s*"generate-message-draft-v1-failure",\s*"generate-role-brain-diff-v1",\s*"generate-role-brain-diff-v1-failure",\s*"generate-role-brain-v1",\s*"generate-role-brain-v1-failure",\s*"import-linkedin-profiles-v1",\s*"import-linkedin-profiles-v1-failure",\s*"infrastructure-canary",\s*"invite-slack-channel-member-v1",\s*"invite-slack-channel-member-v1-failure",\s*"join-ready-sending-mailboxes-v1",\s*"launch-campaign-v1",\s*"launch-campaign-v1-failure",\s*"notify-calcom-booking-v1",\s*"notify-interested-reply-v1",\s*"notify-interested-reply-v1-failure",\s*"notify-landing-search-request-v1",\s*"observe-linkedin-delivery-v1",\s*"poll-linkedin-inbox-v1",\s*"post-submission-card-v1",\s*"prepare-linkedin-stage-v1",\s*"process-calcom-inbox-v1",\s*"process-linkedin-controls-v1",\s*"process-slack-inbox-v1",\s*"process-webhook-inbox-v1",\s*"project-outcome-events-v1",\s*"provision-role-sending-v1",\s*"provision-slack-channel-v1",\s*"provision-slack-channel-v1-failure",\s*"raise-pending-client-chases-v1",\s*"raise-unbooked-candidate-tasks-v1",\s*"rank-role-target-companies-v1",\s*"reconcile-calcom-bookings-v1",\s*"reconcile-provider-v1",\s*"reconcile-sending-v1",\s*"recover-scoped-sending-stops-v1",\s*"redact-agent-transcripts-v1",\s*"redact-context-items-v1",\s*"redact-filtered-profile-snapshots-v1",\s*"redact-webhook-payloads-v1",\s*"refresh-market-company-enrichment-v1",\s*"refresh-market-company-v1",\s*"refresh-market-company-v1-failure",\s*"refresh-person-profile-v1",\s*"refresh-talent-pool-v1",\s*"release-sends-v1",\s*"renew-google-calendar-channels-v1",\s*"renew-sending-days-v1",\s*"replay-autonomous-sourcing-fit-judgement-v1",\s*"replay-autonomous-sourcing-fit-judgement-v1-failure",\s*"replay-autonomous-sourcing-judgement-v1",\s*"replay-autonomous-sourcing-judgement-v1-failure",\s*"request-linkedin-enrollment-stage-v1",\s*"rescore-sourcing-run-v1",\s*"rescore-sourcing-run-v1-failure",\s*"research-market-news-v1",\s*"research-market-news-v1-failure",\s*"respond-sourcing-chat-v1",\s*"respond-sourcing-chat-v1-failure",\s*"run-autonomous-sourcing-cycle-v1",\s*"run-autonomous-sourcing-cycle-v1-failure",\s*"run-autonomous-sourcing-persona-cycle-v1",\s*"run-autonomous-sourcing-persona-cycle-v1-failure",\s*"run-market-refresh-request-v1",\s*"run-market-refresh-request-v1-failure",\s*"run-role-talent-study-v1",\s*"send-linkedin-reply-v1",\s*"send-triage-reply-v1",\s*"send-triage-reply-v1-failure",\s*"setup-calcom-connection-v1",\s*"stop-enrollment-v1",\s*"sweep-context-requests-v1",\s*"sweep-google-calendar-syncs-v1",\s*"sweep-linkedin-replies-v1",\s*"sweep-talent-intelligence-v1",\s*"sync-google-calendar-v1",\s*"sync-slack-threads-v1",\s*"track-market-company-v1",\s*"track-market-company-v1-failure",\s*"update-autonomous-sourcing-learnings-v1",\s*"update-autonomous-sourcing-learnings-v1-failure",\s*"update-submission-card-v1",\s*"write-autonomous-sourcing-personas-v1",\s*"write-autonomous-sourcing-personas-v1-failure"\s*\]/u,
  );
  assert.match(sync, /\["advance-autonomous-sourcing-personas-v1", 2\]/u);
  assert.match(sync, /\["advance-autonomous-sourcing-v1", 1\]/u);
  assert.match(sync, /\["backfill-market-headcount-v1", 2\]/u);
  assert.match(sync, /\["backfill-market-headcount-v1-failure", 1\]/u);
  assert.match(sync, /\["update-autonomous-sourcing-learnings-v1", 1\]/u);
  assert.match(
    sync,
    /\["update-autonomous-sourcing-learnings-v1-failure", 1\]/u,
  );
  assert.match(sync, /\["write-autonomous-sourcing-personas-v1", 1\]/u);
  assert.match(sync, /\["write-autonomous-sourcing-personas-v1-failure", 1\]/u);
  assert.match(sync, /\["build-autonomous-sourcing-target-list-v1", 1\]/u);
  assert.match(
    sync,
    /\["build-autonomous-sourcing-target-list-v1-failure", 1\]/u,
  );
  assert.match(sync, /\["build-context-brain-v1", 3\]/u);
  assert.match(sync, /\["build-context-brain-v1-failure", 1\]/u);
  assert.match(sync, /\["compute-tenure-baselines-v1", 1\]/u);
  assert.match(sync, /\["confirm-autonomous-sourcing-target-company-v1", 1\]/u);
  assert.match(
    sync,
    /\["confirm-autonomous-sourcing-target-company-v1-failure", 1\]/u,
  );
  assert.match(sync, /\["admit-linkedin-candidates-v1", 2\]/u);
  assert.match(sync, /\["poll-linkedin-inbox-v1", 1\]/u);
  assert.match(sync, /\["prepare-linkedin-stage-v1", 2\]/u);
  assert.match(sync, /\["process-linkedin-controls-v1", 1\]/u);
  assert.match(sync, /\["request-linkedin-enrollment-stage-v1", 2\]/u);
  assert.match(sync, /\["dispatch-a2-outbox-v1", 2\]/u);
  assert.match(sync, /\["dispatch-a3-company-brain-outbox-v1", 2\]/u);
  assert.match(sync, /\["dispatch-outbox-v1", 2\]/u);
  assert.match(sync, /\["draw-sourcing-label-samples-v1", 1\]/u);
  assert.match(sync, /\["enqueue-due-company-brain-refreshes-v1", 1\]/u);
  assert.match(sync, /\["enqueue-market-data-refresh-v1", 1\]/u);
  assert.match(sync, /\["enrich-campaign-member-v1", 1\]/u);
  assert.match(sync, /\["enrich-campaign-member-v1-failure", 1\]/u);
  assert.match(sync, /\["enrich-publication-v1", 1\]/u);
  assert.match(sync, /\["enrol-autonomous-sourcing-roles-v1", 1\]/u);
  assert.match(sync, /\["evaluate-sourcing-run-v1", 1\]/u);
  assert.match(sync, /\["evaluate-sourcing-run-v1-failure", 1\]/u);
  assert.match(sync, /\["execute-provider-command-v1", 1\]/u);
  assert.match(sync, /\["execute-provider-command-v1-failure", 1\]/u);
  assert.match(sync, /\["generate-company-brain-v1", 1\]/u);
  assert.match(sync, /\["import-linkedin-profiles-v1", 1\]/u);
  assert.match(sync, /\["import-linkedin-profiles-v1-failure", 1\]/u);
  assert.match(sync, /\["infrastructure-canary", 0\]/u);
  assert.match(sync, /\["join-ready-sending-mailboxes-v1", 1\]/u);
  assert.match(sync, /\["launch-campaign-v1", 1\]/u);
  assert.match(sync, /\["launch-campaign-v1-failure", 1\]/u);
  assert.match(sync, /\["setup-calcom-connection-v1", 2\]/u);
  assert.match(sync, /\["sync-google-calendar-v1", 1\]/u);
  assert.match(sync, /\["sweep-google-calendar-syncs-v1", 1\]/u);
  assert.match(sync, /\["renew-google-calendar-channels-v1", 1\]/u);
  assert.match(sync, /\["process-calcom-inbox-v1", 2\]/u);
  assert.match(sync, /\["reconcile-calcom-bookings-v1", 1\]/u);
  assert.match(sync, /\["notify-calcom-booking-v1", 2\]/u);
  assert.match(sync, /\["notify-landing-search-request-v1", 2\]/u);
  assert.match(sync, /\["raise-unbooked-candidate-tasks-v1", 1\]/u);
  assert.match(sync, /\["rank-role-target-companies-v1", 1\]/u);
  assert.match(sync, /\["notify-interested-reply-v1", 2\]/u);
  assert.match(sync, /\["notify-interested-reply-v1-failure", 1\]/u);
  assert.match(sync, /\["process-webhook-inbox-v1", 2\]/u);
  assert.match(sync, /\["project-outcome-events-v1", 1\]/u);
  assert.match(sync, /\["provision-role-sending-v1", 2\]/u);
  assert.match(sync, /\["raise-pending-client-chases-v1", 1\]/u);
  assert.match(sync, /\["reconcile-provider-v1", 2\]/u);
  assert.match(sync, /\["reconcile-sending-v1", 2\]/u);
  assert.doesNotMatch(sync, /recover-enrollment-controls-v1/u);
  assert.match(sync, /\["recover-scoped-sending-stops-v1", 1\]/u);
  assert.match(sync, /\["redact-agent-transcripts-v1", 1\]/u);
  assert.match(sync, /\["redact-context-items-v1", 1\]/u);
  assert.match(sync, /\["redact-filtered-profile-snapshots-v1", 1\]/u);
  assert.match(sync, /\["redact-webhook-payloads-v1", 1\]/u);
  assert.match(sync, /\["derive-person-career-facts-v1", 1\]/u);
  assert.match(sync, /\["refresh-market-company-enrichment-v1", 1\]/u);
  assert.match(sync, /\["sweep-talent-intelligence-v1", 1\]/u);
  assert.match(sync, /\["refresh-market-company-v1", 1\]/u);
  assert.match(sync, /\["refresh-market-company-v1-failure", 1\]/u);
  assert.match(sync, /\["refresh-person-profile-v1", 2\]/u);
  assert.match(sync, /\["refresh-talent-pool-v1", 1\]/u);
  assert.match(sync, /\["run-market-refresh-request-v1", 1\]/u);
  assert.match(sync, /\["run-market-refresh-request-v1-failure", 1\]/u);
  assert.match(sync, /\["run-role-talent-study-v1", 2\]/u);
  assert.match(sync, /\["track-market-company-v1", 1\]/u);
  assert.match(sync, /\["track-market-company-v1-failure", 1\]/u);
  assert.match(sync, /\["enqueue-market-news-research-v1", 1\]/u);
  assert.match(sync, /\["research-market-news-v1", 1\]/u);
  assert.match(sync, /\["research-market-news-v1-failure", 1\]/u);
  assert.match(sync, /\["release-sends-v1", 1\]/u);
  assert.doesNotMatch(sync, /dispatch-reply-handoffs-v1/u);
  assert.match(sync, /\["renew-sending-days-v1", 1\]/u);
  assert.match(sync, /\["run-autonomous-sourcing-cycle-v1", 1\]/u);
  assert.match(sync, /\["run-autonomous-sourcing-cycle-v1-failure", 1\]/u);
  assert.match(sync, /\["execute-provider-command-v1", 1\]/u);
  assert.match(sync, /\["stop-enrollment-v1", 2\]/u);
  assert.match(sync, /\["sweep-context-requests-v1", 1\]/u);
  assert.match(sync, /\["extract-context-item-v1", 1\]/u);
  assert.match(sync, /\["extract-context-item-v1-failure", 1\]/u);
  assert.match(sync, /\([.]page[.]hasMore \/\/ false\) == false/u);

  const canary = step(
    "Run hosted infrastructure canary",
    "Restore staging web candidate",
  );
  assert.match(canary, /functions\/infrastructure-canary\/invoke/u);
  assert.match(canary, /200\|201\|202\|409/u);
  assert.match(canary, /includeOutput=true/u);
  assert.match(canary, /[.]data[.]id == \$run_id/u);
  assert.match(canary, /[.]data[.]app[.]id == "provena-workflows"/u);
  assert.match(canary, /[.]data[.]function[.]id == "infrastructure-canary"/u);
  assert.match(canary, /[.]data[.]output == \{"status":"ok"\}/u);
  assert.match(canary, /[.]data[.]output == null/u);
  assert.ok(
    canary.indexOf('.data.output == {"status":"ok"}') <
      canary.indexOf(".data.output == null"),
  );
});

test("preflights hosted credentials and restores exact deployments on failure", () => {
  const preflight = step(
    "Preflight staging release configuration",
    "Preflight staging Inngest API",
  );
  assert.match(
    preflight,
    /TRIAGE_INBOX_ENABLED: \$\{\{ vars[.]TRIAGE_INBOX_ENABLED \}\}/u,
  );
  assert.match(
    preflight,
    /EXA_SEARCH_AVAILABLE: \$\{\{ vars[.]EXA_SEARCH_AVAILABLE \}\}/u,
  );
  assert.match(preflight, /loadHostedDatabaseProvisioningConfig\("staging"\)/u);
  assert.match(preflight, /parseWebServerEnv/u);
  assert.match(preflight, /parseWorkflowsEnv/u);
  assert.match(
    preflight,
    /CONTACT_ENRICHMENT_ENABLED: \$\{\{ vars[.]CONTACT_ENRICHMENT_ENABLED \}\}/u,
  );
  assert.doesNotMatch(
    preflight,
    /CONTACT_ENRICHMENT_ENABLED: \$\{\{ secrets[.]/u,
  );
  assert.match(
    preflight,
    /MARKET_REFRESH_ENABLED: \$\{\{ vars[.]MARKET_REFRESH_ENABLED \}\}/u,
  );
  assert.doesNotMatch(preflight, /MARKET_REFRESH_ENABLED: \$\{\{ secrets[.]/u);
  for (const gateName of [
    "MCP_CONNECT_ENABLED",
    "MCP_OAUTH_REDIRECT_ALLOWLIST",
    "MCP_PUBLIC_ORIGIN",
  ]) {
    assert.match(
      preflight,
      new RegExp(`${gateName}: \\$\\{\\{ vars[.]${gateName} \\}\\}`, "u"),
    );
    assert.doesNotMatch(
      preflight,
      new RegExp(`${gateName}: \\$\\{\\{ secrets[.]`, "u"),
    );
  }
  assert.match(
    preflight,
    /TALENT_INTELLIGENCE_ENABLED: \$\{\{ vars[.]TALENT_INTELLIGENCE_ENABLED \}\}/u,
  );
  assert.doesNotMatch(
    preflight,
    /TALENT_INTELLIGENCE_ENABLED: \$\{\{ secrets[.]/u,
  );
  assert.match(
    preflight,
    /CRUSTDATA_API_KEY: \$\{\{ secrets[.]CRUSTDATA_API_KEY \}\}/u,
  );
  assert.match(preflight, /EXA_API_KEY: \$\{\{ secrets[.]EXA_API_KEY \}\}/u);
  assert.match(
    preflight,
    /SND06_INACTIVE_CAMPAIGN_ENABLED: \$\{\{ vars[.]SND06_INACTIVE_CAMPAIGN_ENABLED \}\}/u,
  );
  for (const requiredName of [
    "NEXT_PUBLIC_SENTRY_DSN",
    "SENTRY_AUTH_TOKEN",
    "SENTRY_ORG",
    "SENTRY_WEB_DSN",
    "SENTRY_WEB_OTLP_TRACES_ENDPOINT",
    "SENTRY_WEB_OTLP_HEADERS",
    "SENTRY_WEB_PROJECT",
    "SENTRY_WORKFLOWS_DSN",
    "SENTRY_WORKFLOWS_OTLP_TRACES_ENDPOINT",
    "SENTRY_WORKFLOWS_OTLP_HEADERS",
    "SENTRY_WORKFLOWS_PROJECT",
  ]) {
    assert.match(
      preflight,
      new RegExp(`test -n "\\$\\{${requiredName}\\}"`, "u"),
    );
  }
  assert.match(preflight, /SENTRY_DSN: process[.]env[.]SENTRY_WEB_DSN/u);
  assert.match(preflight, /process[.]env[.]SENTRY_WEB_OTLP_TRACES_ENDPOINT/u);
  assert.match(preflight, /process[.]env[.]SENTRY_WEB_OTLP_HEADERS/u);
  assert.match(preflight, /SENTRY_DSN: process[.]env[.]SENTRY_WORKFLOWS_DSN/u);
  assert.match(
    preflight,
    /process[.]env[.]SENTRY_WORKFLOWS_OTLP_TRACES_ENDPOINT/u,
  );
  assert.match(preflight, /process[.]env[.]SENTRY_WORKFLOWS_OTLP_HEADERS/u);
  assert.ok(
    workflow.indexOf("- name: Preflight staging release configuration") <
      workflow.indexOf("- name: Provision hosted database"),
  );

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

test("forwards scoped Sending policy only to workflow runtime and release preflight", () => {
  const preflight = step(
    "Preflight staging release configuration",
    "Preflight staging Inngest API",
  );
  const deployment = step(
    "Deploy staging workflow candidate",
    "Check staging workflow candidate",
  );
  for (const name of ["SENDING_AUTHORITY_POLICY", "SENDING_SCOPED_GRANT_ID"]) {
    assert.ok(preflight.includes(name + ": ${{ vars." + name + " }}"));
    assert.ok(deployment.includes(name + ": ${{ vars." + name + " }}"));
    assert.ok(deployment.includes(`--env="${name}=\${${name}}"`));
  }
  const web = step(
    "Deploy staging web candidate",
    "Check staging web candidate",
  );
  assert.doesNotMatch(web, /SENDING_AUTHORITY_POLICY|SENDING_SCOPED_GRANT_ID/u);
});

test("scoped staging maintenance preserves source checks and requires retired Inngest admission", () => {
  const bridge = step(
    "Prepare reviewed staging contract bridge",
    "Select staging serving deployments",
  );
  assert.match(
    bridge,
    /SCOPED_SENDING_CONTRACT_BRIDGE: \$\{\{ inputs[.]scoped_sending_contract_bridge \}\}/u,
  );
  assert.match(bridge, /TARGET_SCHEMA_HEAD.*20261001020000/su);
  assert.match(bridge, /TARGET_SCHEMA_MINIMUM_RUNTIME.*20261001020000/su);
  assert.match(bridge, /[.]schemaRevision == "20260924060000"/u);
  assert.match(bridge, /[.]minimumRuntimeSchemaRevision == "20260923073824"/u);
  assert.match(bridge, /[.]schemaRevision == "20261001020000"/u);
  assert.match(bridge, /[.]minimumRuntimeSchemaRevision == "20261001020000"/u);
  assert.match(
    bridge,
    /githubCommitSha == "cc8dd842e4fc8d9ee955953324df9049cd31bbb0"/u,
  );
  assert.match(bridge, /[.]sendingReleaseEnabled == false/u);
  assert.match(bridge, /[.]data[.]isArchived == true/u);
  assert.match(bridge, /test "\$\{HISTORICAL_CONTRACT_BRIDGE\}" = "false"/u);
  for (const gate of [
    "EXPECTED_INSTANTLY_PROVIDER_EXECUTION_ENABLED",
    "EXPECTED_SENDING_RELEASE_ENABLED",
    "EXPECTED_SND06_INACTIVE_CAMPAIGN_ENABLED",
    "TRIAGE_REPLY_SEND_ENABLED",
  ]) {
    assert.ok(bridge.includes(`test "\${${gate}}" != "1"`));
  }
  assert.ok(
    bridge.indexOf("--verify-scoped-sending-contract-bridge") <
      bridge.indexOf(" promote "),
  );
  assert.doesNotMatch(
    readFileSync(
      fileURLToPath(
        new URL(
          "../../.github/workflows/deploy-production.yml",
          import.meta.url,
        ),
      ),
      "utf8",
    ),
    /scoped_sending_contract_bridge/u,
  );
});

test("forwards the exact-send drill only to staging workflows and verifies its resolved pair", () => {
  const preflight = step(
    "Preflight staging release configuration",
    "Preflight staging Inngest API",
  );
  const deployment = step(
    "Deploy staging workflow candidate",
    "Check staging workflow candidate",
  );
  const web = step(
    "Deploy staging web candidate",
    "Check staging web candidate",
  );
  for (const name of [
    "TRIAGE_REPLY_DRILL_SEND_ID",
    "TRIAGE_REPLY_DRILL_EXPIRES_AT",
  ]) {
    assert.ok(preflight.includes(name + ": ${{ vars." + name + " }}"));
    assert.ok(deployment.includes(`--env="${name}=\${${name}}"`));
    assert.ok(!web.includes(name));
  }
  assert.equal(
    workflow.match(/\(del\(\.triageReplyDrill\) \| keys \| sort\)/gu)?.length,
    2,
  );
  assert.equal(
    workflow.match(
      /sendId: \$expected_drill_send_id, expiresAt: \$expected_drill_expires_at/gu,
    )?.length,
    2,
  );
  const production = readFileSync(
    new URL("../../.github/workflows/deploy-production.yml", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(production, /TRIAGE_REPLY_DRILL_/u);
});

test("permits cleanup or renewal of an existing drill without relaxing serving readiness", () => {
  const filters = [
    step(
      "Preflight serving workflow deployment compatibility",
      "Provision hosted database",
    ).match(
      /--arg target_floor "\$\{TARGET_SCHEMA_MINIMUM_RUNTIME\}" '([\s\S]*?)' "\$\{response_file\}"/u,
    )?.[1],
    step(
      "Recheck serving workflow deployment after migration",
      "Deploy staging workflow candidate",
    ).match(
      /--arg runtime_minimum "\$\{PREVIOUS_RUNTIME_MINIMUM\}" '([\s\S]*?)' "\$\{response_file\}"/u,
    )?.[1],
  ];
  const revision = "20260920150000";
  const ready = {
    contactEnrichmentEnabled: false,
    instantlyProviderExecutionEnabled: true,
    minimumRuntimeSchemaRevision: revision,
    runtimeMaximumSchemaRevision: revision,
    runtimeMinimumSchemaRevision: revision,
    schemaRevision: revision,
    sendingReleaseEnabled: false,
    snd06InactiveCampaignEnabled: false,
    status: "ready",
  };
  const drill = {
    sendId: "11111111-1111-4111-8111-111111111111",
    // An expired serving selection must still permit its safe removal.
    expiresAt: "2026-09-19T00:00:00.000Z",
  };
  const cases = [
    { body: ready, allowed: true },
    { body: { ...ready, triageReplyDrill: drill }, allowed: true },
    { body: { ...ready, triageReplyDrill: null }, allowed: false },
    {
      body: { ...ready, triageReplyDrill: { ...drill, sendId: "wrong" } },
      allowed: false,
    },
    {
      body: { ...ready, triageReplyDrill: { ...drill, expiresAt: 123 } },
      allowed: false,
    },
    {
      body: { ...ready, triageReplyDrill: { ...drill, unexpected: true } },
      allowed: false,
    },
    {
      body: { ...ready, triageReplyDrill: drill, unexpected: true },
      allowed: false,
    },
    {
      body: { ...ready, triageReplyDrill: drill, status: "unavailable" },
      allowed: false,
    },
    {
      body: {
        ...ready,
        triageReplyDrill: drill,
        runtimeMaximumSchemaRevision: "20260914020000",
      },
      allowed: false,
    },
  ];
  for (const filter of filters) {
    assert.ok(filter);
    // No comparison against the replacement deployment's settings: disabling
    // the gate or changing the expiry intentionally changes those settings.
    assert.doesNotMatch(filter, /expected_drill/u);
    for (const { body, allowed } of cases) {
      const result: ReturnType<typeof spawnSync> = spawnSync(
        "jq",
        [
          "--exit-status",
          ...[
            "target_head",
            "target_floor",
            "head",
            "floor",
            "runtime_minimum",
            "runtime_maximum",
          ].flatMap((name) => ["--arg", name, revision]),
          filter,
        ],
        { input: JSON.stringify(body), encoding: "utf8" },
      );
      assert.equal(
        result.status === 0,
        allowed,
        `${JSON.stringify(body)}: ${result.stderr}`,
      );
    }
  }
});

test("archived staging resumption is opt-in and brackets canonical readiness before registry sync", () => {
  assert.match(
    workflow,
    /resume_archived_workflows:\n\s+description:[^\n]+\n\s+required: true\n\s+default: false\n\s+type: boolean/u,
  );
  const admission = step(
    "Verify archived staging workflow resumption",
    "Claim release lane",
  );
  const wait = step(
    "Wait for staging operator unarchive",
    "Sync and verify staging workflow registry",
  );
  for (const source of [admission, wait]) {
    assert.match(
      source,
      /if: \$\{\{ inputs[.]resume_archived_workflows(?: \|\| \(inputs[.]linkedin_staging_bridge \|\| inputs[.]runtime_staging_bridge\))? \}\}/u,
    );
    assert.match(
      source,
      /INNGEST_API_KEY: \$\{\{ secrets[.]INNGEST_API_KEY \}\}/u,
    );
    assert.match(source, /test "\$\{INNGEST_ENVIRONMENT\}" = "staging"/u);
    assert.match(
      source,
      /[.]data[.]latestSync[.]url == "https:\/\/provena-workflows-staging[.]vercel[.]app\/api\/inngest"/u,
    );
    assert.doesNotMatch(source, /--request|--data|PATCH|POST|DELETE/u);
  }
  assert.ok(
    workflow.indexOf("- name: Verify archived staging workflow resumption") <
      workflow.indexOf("- name: Claim release lane"),
  );
  assert.ok(
    workflow.indexOf("- name: Check canonical staging workflow") <
      workflow.indexOf("- name: Wait for staging operator unarchive"),
  );
  assert.match(wait, /deadline=\$\(\(SECONDS \+ 120\)\)/u);
  assert.match(wait, /attempt <= 60/u);
  assert.match(wait, /request_timeout > 10/u);
  assert.match(wait, /--max-time "\$\{request_timeout\}"/u);
});

test("staging resume admission and operator wait execute fail-closed identity, scope and polling checks", () => {
  const script = (name: string, next: string) => {
    const source = step(name, next);
    const marker = "        run: |\n";
    const start = source.indexOf(marker);
    assert.notEqual(start, -1);
    return source.slice(start + marker.length);
  };
  const admission = script(
    "Verify archived staging workflow resumption",
    "Claim release lane",
  );
  const wait = script(
    "Wait for staging operator unarchive",
    "Sync and verify staging workflow registry",
  );
  const root = mkdtempSync(join(tmpdir(), "provena-staging-unarchive-"));
  const countFile = join(root, "count");
  const argumentsFile = join(root, "arguments");
  const sleepFile = join(root, "sleeps");
  const latestSync = {
    url: "https://provena-workflows-staging.vercel.app/api/inngest",
  };
  const archived = {
    data: { id: "provena-workflows", isArchived: true, latestSync },
  };
  const active = {
    data: { id: "provena-workflows", isArchived: false, latestSync },
  };
  writeFileSync(
    join(root, "sleep"),
    '#!/bin/sh\nprintf "%s\\n" "$1" >> "$SLEEP_FILE"\n',
    { mode: 0o755 },
  );
  writeFileSync(
    join(root, "curl"),
    `#!/bin/bash
set -eu
count=0
if [[ -f "$COUNT_FILE" ]]; then count="$(cat "$COUNT_FILE")"; fi
count=$((count + 1))
printf '%s' "$count" > "$COUNT_FILE"
printf '%s\\n' "$@" >> "$ARGUMENTS_FILE"
write_status=false
while (($#)); do
  if [[ "$1" == "--dump-header" ]]; then printf 'Retry-After: %s\\r\\n' "$RETRY_AFTER" > "$2"; shift;
  elif [[ "$1" == "--output" ]]; then output="$2"; shift;
  elif [[ "$1" == "--write-out" ]]; then write_status=true; shift; fi
  shift
done
if [[ "$MODE" != "fixed" && "$count" -ge 3 ]]; then
  printf '%s' "$ACTIVE_RESPONSE" > "$output"
  status=200
else
  printf '%s' "$RESPONSE" > "$output"
  status="$HTTP_STATUS"
fi
if [[ "$MODE" == "transport" && "$count" -lt 3 ]]; then echo "untrusted provider transport detail" >&2; exit 28; fi
if [[ "$write_status" == "true" ]]; then printf '%s' "$status";
elif [[ "$status" != "200" ]]; then exit 22; fi
`,
    { mode: 0o755 },
  );
  const execute = (
    source: string,
    response: unknown,
    overrides: Record<string, string> = {},
  ) => {
    rmSync(countFile, { force: true });
    writeFileSync(argumentsFile, "");
    writeFileSync(sleepFile, "");
    return spawnSync("bash", ["-eu", "-c", source], {
      encoding: "utf8",
      timeout: 10_000,
      env: {
        PATH: `${root}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin`,
        RUNNER_TEMP: root,
        COUNT_FILE: countFile,
        ARGUMENTS_FILE: argumentsFile,
        SLEEP_FILE: sleepFile,
        RETRY_AFTER: "",
        GITHUB_REF: "refs/heads/main",
        RELEASE_BATCH: "",
        RELEASE_BATCHES_ENABLED: "",
        MAINTENANCE_REQUESTED: "false",
        INNGEST_API_KEY: "synthetic",
        INNGEST_ENVIRONMENT: "staging",
        VERCEL_WORKFLOWS_ORIGIN: "https://provena-workflows-staging.vercel.app",
        SENDING_RELEASE_ENABLED: "",
        SND06_INACTIVE_CAMPAIGN_ENABLED: "",
        TRIAGE_REPLY_SEND_ENABLED: "",
        MODE: "fixed",
        RESPONSE: JSON.stringify(response),
        ACTIVE_RESPONSE: JSON.stringify(active),
        HTTP_STATUS: "200",
        ...overrides,
      },
    });
  };
  try {
    assert.equal(execute(admission, archived).status, 0);
    assert.equal(readFileSync(countFile, "utf8"), "1");
    for (const overrides of [
      { GITHUB_REF: "refs/heads/other" },
      { RELEASE_BATCH: "123" },
      { RELEASE_BATCHES_ENABLED: "1" },
      { MAINTENANCE_REQUESTED: "true" },
      { INNGEST_API_KEY: "" },
      { INNGEST_ENVIRONMENT: "production" },
      { VERCEL_WORKFLOWS_ORIGIN: "https://provena-workflows.vercel.app" },
      { SENDING_RELEASE_ENABLED: "1" },
      { SND06_INACTIVE_CAMPAIGN_ENABLED: "1" },
      { TRIAGE_REPLY_SEND_ENABLED: "1" },
    ]) {
      assert.notEqual(execute(admission, archived, overrides).status, 0);
      assert.equal(readFileSync(argumentsFile, "utf8"), "");
    }
    for (const response of [
      active,
      { data: { id: "provena-workflows", latestSync } },
      { data: { id: "another-app", isArchived: true, latestSync } },
      {
        data: {
          id: "provena-workflows",
          isArchived: true,
          latestSync: {
            url: "https://provena-workflows.vercel.app/api/inngest",
          },
        },
      },
      null,
    ]) {
      assert.notEqual(execute(admission, response).status, 0);
    }
    assert.notEqual(
      execute(admission, archived, { HTTP_STATUS: "403" }).status,
      0,
    );
    assert.equal(execute(wait, archived, { MODE: "active" }).status, 0);
    assert.equal(readFileSync(countFile, "utf8"), "3");
    assert.doesNotMatch(
      readFileSync(argumentsFile, "utf8"),
      /--request|--data/u,
    );
    for (const response of [
      active,
      { data: { id: "provena-workflows", latestSync } },
    ]) {
      assert.equal(execute(wait, response).status, 0);
      assert.equal(readFileSync(countFile, "utf8"), "1");
    }
    assert.notEqual(execute(wait, archived).status, 0);
    assert.equal(readFileSync(countFile, "utf8"), "60");
    for (const response of [
      { data: { id: "another-app", isArchived: false, latestSync } },
      { data: { id: "provena-workflows", isArchived: null, latestSync } },
      { data: { id: "provena-workflows", isArchived: "false", latestSync } },
      { data: { id: "provena-workflows", isArchived: false } },
      {
        data: {
          id: "provena-workflows",
          isArchived: false,
          latestSync: {
            url: "https://provena-workflows.vercel.app/api/inngest",
          },
        },
      },
      null,
    ]) {
      assert.notEqual(execute(wait, response).status, 0);
      assert.equal(readFileSync(countFile, "utf8"), "1");
    }
    for (const status of ["429", "500", "502", "503", "504"]) {
      assert.equal(
        execute(wait, archived, { MODE: "transient", HTTP_STATUS: status })
          .status,
        0,
      );
      assert.equal(readFileSync(countFile, "utf8"), "3");
    }
    assert.notEqual(execute(wait, archived, { HTTP_STATUS: "503" }).status, 0);
    assert.equal(readFileSync(countFile, "utf8"), "60");
    const transport = execute(wait, archived, { MODE: "transport" });
    assert.equal(transport.status, 0);
    assert.doesNotMatch(
      transport.stderr,
      /untrusted provider transport detail/u,
    );
    assert.match(transport.stderr, /reason=transport_failed/u);
    assert.equal(
      execute(wait, archived, {
        MODE: "transient",
        HTTP_STATUS: "429",
        RETRY_AFTER: "9",
      }).status,
      0,
    );
    assert.equal(readFileSync(sleepFile, "utf8"), "9\n9\n");
    for (const status of ["400", "401", "403", "404"]) {
      assert.notEqual(
        execute(wait, archived, { HTTP_STATUS: status }).status,
        0,
      );
      assert.equal(readFileSync(countFile, "utf8"), "1");
    }
    assert.notEqual(
      execute(wait, active, { INNGEST_ENVIRONMENT: "production" }).status,
      0,
    );
    assert.equal(readFileSync(argumentsFile, "utf8"), "");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("archived staging resumption rejects enabled or unproven retained runtime gates before provisioning", () => {
  const root = mkdtempSync(join(tmpdir(), "provena-staging-retained-gates-"));
  const revision = "20260920150000";
  const ready = {
    minimumRuntimeSchemaRevision: revision,
    runtimeMaximumSchemaRevision: revision,
    runtimeMinimumSchemaRevision: revision,
    schemaRevision: revision,
    sendingReleaseEnabled: false,
    status: "ready",
  };
  writeFileSync(
    join(root, "pnpm"),
    `#!/bin/bash
set -eu
while (($#)); do
  if [[ "$1" == "--output" ]]; then output="$2"; shift; fi
  shift
done
printf '%s' "$RESPONSE" > "$output"
printf '200'
`,
    { mode: 0o755 },
  );
  try {
    for (const { name, next, body, gates } of [
      {
        name: "Preflight serving web deployment compatibility",
        next: "Preflight serving workflow deployment compatibility",
        body: ready,
        gates: ["sendingReleaseEnabled"],
      },
      {
        name: "Preflight serving workflow deployment compatibility",
        next: "Provision hosted database",
        body: {
          ...ready,
          contactEnrichmentEnabled: false,
          instantlyProviderExecutionEnabled: false,
          snd06InactiveCampaignEnabled: false,
        },
        gates: [
          "sendingReleaseEnabled",
          "instantlyProviderExecutionEnabled",
          "snd06InactiveCampaignEnabled",
        ],
      },
    ]) {
      const source = step(name, next);
      assert.match(
        source,
        /RESUME_ARCHIVED_WORKFLOWS: \$\{\{ inputs[.]resume_archived_workflows \}\}/u,
      );
      assert.ok(
        workflow.indexOf(`- name: ${name}`) <
          workflow.indexOf("- name: Provision hosted database"),
      );
      const marker = "        run: |\n";
      const start = source.indexOf(marker);
      assert.notEqual(start, -1);
      const script = source.slice(start + marker.length);
      const execute = (response: unknown, resume = "true") => {
        const output = join(root, "outputs");
        writeFileSync(output, "");
        const result = spawnSync("bash", ["-eu", "-c", script], {
          encoding: "utf8",
          timeout: 10_000,
          env: {
            PATH: `${root}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin`,
            RUNNER_TEMP: root,
            GITHUB_OUTPUT: output,
            VERCEL_CLI_VERSION: "synthetic",
            PREVIOUS_DEPLOYMENT_URL: "synthetic-staging.vercel.app",
            HEALTHCHECK_TOKEN: "synthetic",
            TARGET_SCHEMA_HEAD: revision,
            TARGET_SCHEMA_MINIMUM_RUNTIME: revision,
            RESUME_ARCHIVED_WORKFLOWS: resume,
            RESPONSE: JSON.stringify(response),
          },
        });
        return { ...result, outputs: readFileSync(output, "utf8") };
      };
      assert.equal(execute(body).status, 0);
      for (const gate of gates) {
        for (const value of [true, null, "false", undefined]) {
          const result = execute({ ...body, [gate]: value });
          assert.notEqual(result.status, 0, `${name}: ${gate}=${value}`);
          assert.equal(result.outputs, "");
        }
        // Ordinary deployments must still be able to replace an enabled runtime.
        assert.equal(execute({ ...body, [gate]: true }, "false").status, 0);
      }
      const legacy = { ...ready };
      Reflect.deleteProperty(legacy, "sendingReleaseEnabled");
      assert.notEqual(execute(legacy).status, 0);
      assert.equal(execute(legacy, "false").status, 0);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
