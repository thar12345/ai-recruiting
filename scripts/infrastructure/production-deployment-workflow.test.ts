import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const workflow = readFileSync(
  fileURLToPath(
    new URL("../../.github/workflows/deploy-production.yml", import.meta.url),
  ),
  "utf8",
);
const memberBootstrapWorkflow = readFileSync(
  fileURLToPath(
    new URL(
      "../../.github/workflows/bootstrap-production-member.yml",
      import.meta.url,
    ),
  ),
  "utf8",
);

const chatRolloutWorkflow = readFileSync(
  fileURLToPath(
    new URL(
      "../../.github/workflows/chat-rollout-production.yml",
      import.meta.url,
    ),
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

test("uses curl-compatible long option arguments", () => {
  assert.doesNotMatch(workflow, /--(?:data|header)=/u);
});

test("keeps Vercel auth out of forwarded curl arguments", () => {
  const commands = vercelCurlCommands();
  assert.equal(commands.length, 11);
  for (const command of commands) {
    assert.match(command, /--deployment "[^"]+" \\/u);
    assert.match(command, /\n\s+-- \\/u);
    assert.doesNotMatch(command, /--token/u);
  }
});

test("authenticates cloud Inngest registry probes", () => {
  const previous = step(
    "Preflight serving workflow deployment compatibility",
    "Provision hosted database",
  );
  const candidate = step(
    "Check production workflow candidate",
    "Record production workflow candidate identity",
  );
  const canonical = step(
    "Check canonical production workflow",
    "Sync and verify production workflow registry",
  );
  assertSignedRegistryProbe(previous);
  assertSignedRegistryProbe(candidate);
  assertSignedRegistryProbe(canonical);
  assert.match(previous, /[.]function_count \| type == "number"/u);
  assert.match(candidate, /[.]function_count == 132/u);
  assert.match(canonical, /[.]function_count == 132/u);
  const recoveryStart = workflow.indexOf(
    "- name: Verify recovered production service",
  );
  assert.notEqual(recoveryStart, -1);
  const recovery = workflow.slice(recoveryStart);
  assertSignedRegistryProbe(recovery);
  assert.match(recovery, /[.]function_count == \$expected_count/u);
  assert.match(
    recovery,
    /registry_signature_header=\(\)[\s\S]*if \[\[ "\$\{recovered_workflow_format\}" != "bootstrap" \]\]; then[\s\S]*"\$\{registry_signature_header\[@\]\}"/u,
  );
  assert.equal(
    workflow.match(/create-inngest-get-signature[.]ts/gu)?.length,
    4,
  );
  assert.equal(workflow.match(/X-Inngest-Signature/gu)?.length, 4);
  assert.doesNotMatch(
    workflow,
    /create-inngest-get-signature[.]ts\s+"\$\{INNGEST_SIGNING_KEY\}"/u,
  );
});

test("runs production for an admitted batch or a reviewed release-branch request", () => {
  assert.match(workflow, /push:\s+branches:\s+- production-release/u);
  assert.match(workflow, /workflow_dispatch:/u);
  assert.match(workflow, /release-batches-cli[.]ts claim/u);
  assert.doesNotMatch(
    workflow.slice(0, workflow.indexOf("permissions:")),
    /paths:/u,
  );
  assert.match(workflow, /environment: production/u);
  assert.match(workflow, /deployments: write/u);
  assert.match(workflow, /group: release-lane/u);
  assert.match(workflow, /cancel-in-progress: false/u);
  assert.match(workflow, /VERCEL_WEB_PROJECT_ID/u);
  assert.match(workflow, /VERCEL_WORKFLOWS_PROJECT_ID/u);
  assert.match(workflow, /provena-web-production/u);
  assert.match(workflow, /provena-workflows-production/u);
  assert.equal(
    workflow.match(/\/v9\/projects\/\$\{VERCEL_PROJECT_ID\}\/domains/gu)
      ?.length,
    2,
  );
  for (const project of [
    "provena-web-production",
    "provena-workflows-production",
  ]) {
    assert.ok(workflow.includes(`--arg project "${project}"`));
  }
  assert.equal(
    workflow.match(
      /--from-file scripts\/infrastructure\/production-project-domains[.]jq/gu,
    )?.length,
    2,
  );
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

test("uses the public app origin for both runtimes and Vercel for release probes", () => {
  assert.match(workflow, /^      APP_ORIGIN: https:\/\/useprovena[.]ai$/mu);
  assert.equal(
    workflow.match(/--env="APP_ORIGIN=\$\{APP_ORIGIN\}"/gu)?.length,
    2,
  );
  assert.doesNotMatch(workflow, /APP_ORIGIN: .*VERCEL_WEB_ORIGIN/u);
  const capture = step(
    "Capture canonical production web deployment",
    "Capture canonical production workflow deployment",
  );
  assert.match(
    capture,
    /test "\$\{canonical_origin\}" = "https:\/\/provena-web-production[.]vercel[.]app"/u,
  );
});

test("allows only verified production routes for the public website", () => {
  const web = "provena-web-production";
  const worker = "provena-workflows-production";
  const route = (name: string) => ({ name, verified: true, redirect: null });
  const canonical = route(web + ".vercel.app");
  const apex = route("useprovena.ai");
  const www = {
    ...route("www.useprovena.ai"),
    redirect: apex.name,
    redirectStatusCode: 308,
  };
  const filter = fileURLToPath(
    new URL("./production-project-domains.jq", import.meta.url),
  );
  function accepts(
    project: string,
    domains: object[],
    next: number | null = null,
  ) {
    const result = spawnSync(
      "jq",
      ["-e", "--arg", "project", project, "-f", filter],
      {
        input: JSON.stringify({ domains, pagination: { next } }),
      },
    );
    assert.ifError(result.error);
    assert.ok(
      result.status === 0 || result.status === 1,
      result.stderr.toString(),
    );
    return result.status === 0;
  }
  assert.equal(accepts(web, [canonical]), false);
  assert.ok(accepts(web, [apex, canonical]));
  assert.ok(accepts(web, [www, canonical, apex]));
  assert.ok(accepts(worker, [route(worker + ".vercel.app")]));
  for (const domains of [
    [apex],
    [canonical, www],
    [canonical, apex, apex],
    [canonical, route("other.example")],
    [canonical, { ...apex, verified: false }],
    [canonical, { ...apex, gitBranch: "preview" }],
    [canonical, { ...apex, customEnvironmentId: "staging" }],
    [canonical, { ...apex, redirect: www.name }],
    [canonical, apex, { ...www, redirect: "other.example" }],
    [canonical, apex, { ...www, redirectStatusCode: 302 }],
  ])
    assert.equal(accepts(web, domains), false);
  assert.equal(accepts(web, [canonical, apex], 1), false);
  assert.equal(accepts(worker, [route(worker + ".vercel.app"), apex]), false);
});

test("checks web and workflow runtimes against their own schema floors", () => {
  const schema = step(
    "Read checked schema contract",
    "Build production web candidate",
  );
  assert.match(schema, /webRuntimeMinimum: WEB_MIN_SCHEMA_REVISION/u);
  assert.match(schema, /workerRuntimeMinimum: WORKER_MIN_SCHEMA_REVISION/u);
  assert.match(schema, /web_runtime_minimum=.*[.]webRuntimeMinimum/u);
  assert.match(schema, /worker_runtime_minimum=.*[.]workerRuntimeMinimum/u);
  assert.doesNotMatch(schema, /echo "runtime_minimum=/u);

  for (const [name, nextName] of [
    [
      "Check production workflow candidate",
      "Record production workflow candidate identity",
    ],
    [
      "Check canonical production workflow",
      "Sync and verify production workflow registry",
    ],
  ] as const) {
    assert.match(
      step(name, nextName),
      /TARGET_RUNTIME_MINIMUM: \$\{\{ steps[.]schema[.]outputs[.]worker_runtime_minimum \}\}/u,
    );
  }

  for (const [name, nextName] of [
    [
      "Check production web candidate readiness",
      "Record production web candidate identity",
    ],
    ["Check canonical production web readiness", "Record deployment evidence"],
  ] as const) {
    assert.match(
      step(name, nextName),
      /TARGET_RUNTIME_MINIMUM: \$\{\{ steps[.]schema[.]outputs[.]web_runtime_minimum \}\}/u,
    );
  }

  const recovery = workflow.slice(
    workflow.indexOf("- name: Verify recovered production service"),
  );
  assert.match(
    recovery,
    /TARGET_WORKER_RUNTIME_MINIMUM: \$\{\{ steps[.]schema[.]outputs[.]worker_runtime_minimum \}\}/u,
  );
  assert.match(
    recovery,
    /recovered_workflow_runtime_minimum="\$\{TARGET_WORKER_RUNTIME_MINIMUM\}"/u,
  );
  assert.doesNotMatch(workflow, /steps[.]schema[.]outputs[.]runtime_minimum/u);
});

test("checks the workflow-only readiness gates across a compatible cutover", () => {
  const preflight = step(
    "Preflight serving workflow deployment compatibility",
    "Provision hosted database",
  );
  const afterMigration = step(
    "Recheck serving workflow deployment after migration",
    "Deploy production workflow candidate",
  );

  for (const source of [preflight, afterMigration]) {
    assert.match(source, /\] or\s+\(\(keys \| sort\) == \[/u);
    assertCurrentWorkflowReadinessContract(source);
  }

  for (const [name, nextName] of [
    [
      "Check production workflow candidate",
      "Record production workflow candidate identity",
    ],
    [
      "Check canonical production workflow",
      "Sync and verify production workflow registry",
    ],
  ] as const) {
    const source = step(name, nextName);
    assert.doesNotMatch(source, /\] or\s+\(\(keys \| sort\) == \[/u);
    assertCurrentWorkflowReadinessContract(source);
    assertExpectedSendingGateValues(source);
  }

  for (const [name, nextName] of [
    [
      "Check production web candidate readiness",
      "Record production web candidate identity",
    ],
    ["Check canonical production web readiness", "Record deployment evidence"],
  ] as const) {
    const source = step(name, nextName);
    assert.match(
      source,
      /\(keys \| sort\) == \[\s+"minimumRuntimeSchemaRevision",\s+"runtimeMaximumSchemaRevision",\s+"runtimeMinimumSchemaRevision",\s+"schemaRevision",\s+"sendingReleaseEnabled",\s+"slackClientApprovalEnabled",\s+"status"/u,
    );
    assert.match(
      source,
      /EXPECTED_SENDING_RELEASE_ENABLED: \$\{\{ vars[.]SENDING_RELEASE_ENABLED \}\}/u,
    );
    assert.match(
      source,
      /EXPECTED_SLACK_CLIENT_APPROVAL_ENABLED: \$\{\{ vars[.]SLACK_CLIENT_APPROVAL_ENABLED \}\}/u,
    );
    assert.match(source, /[.]sendingReleaseEnabled \| type == "boolean"/u);
    assert.match(source, /[.]slackClientApprovalEnabled \| type == "boolean"/u);
    assert.match(
      source,
      /[.]sendingReleaseEnabled == \(\$expected_sending_release_enabled == "1"\)/u,
    );
    assert.match(
      source,
      /[.]slackClientApprovalEnabled == \(\$expected_slack_client_approval_enabled == "1"\)/u,
    );
    assert.doesNotMatch(source, /contactEnrichmentEnabled/u);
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

test("request validation admits both bootstrap modes and refuses malformed requests", () => {
  const authorization = step(
    "Authorize staged production release",
    "Check out repository",
  );
  const start = authorization.indexOf("jq --exit-status '");
  const end = authorization.indexOf("release_ref_file=", start);
  assert.ok(start >= 0 && end > start);
  const validation = authorization.slice(start, end);
  const root = mkdtempSync(path.join(tmpdir(), "provena-release-request-"));
  const requestFile = path.join(root, "request.json");
  const releaseSha = "a".repeat(40);
  const execute = (request: unknown) => {
    writeFileSync(requestFile, JSON.stringify(request));
    return spawnSync(
      "bash",
      [
        "-eu",
        "-c",
        'request_file="$REQUEST_FILE"\n' +
          validation +
          'printf "%s\\n" "${release_sha}" "${bootstrap_foundation}" "${sourcing_contract_bridge}"',
      ],
      {
        encoding: "utf8",
        env: {
          PATH: "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin",
          REQUEST_FILE: requestFile,
        },
      },
    );
  };
  try {
    for (const bootstrapFoundation of [true, false]) {
      const result = execute({ releaseSha, bootstrapFoundation });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(
        result.stdout,
        `${releaseSha}\n${bootstrapFoundation}\nfalse\n`,
      );
    }
    for (const linkedInProductionBridge of [true, false]) {
      const result = execute({
        releaseSha,
        bootstrapFoundation: false,
        linkedInProductionBridge,
      });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(
        result.stdout,
        `${releaseSha}\nfalse\n${linkedInProductionBridge}\n`,
      );
    }
    for (const retiredKey of [
      "sourcingContractBridge",
      "candidateReviewContractBridge",
      "outreachContractBridge",
    ]) {
      assert.equal(
        execute({ releaseSha, bootstrapFoundation: false, [retiredKey]: false })
          .status,
        0,
      );
    }
    for (const request of [
      { releaseSha, bootstrapFoundation: false, sourcingContractBridge: true },
      {
        releaseSha,
        bootstrapFoundation: false,
        candidateReviewContractBridge: true,
      },
      { releaseSha, bootstrapFoundation: false, outreachContractBridge: true },
      { releaseSha, bootstrapFoundation: true, linkedInProductionBridge: true },
      {
        releaseSha,
        bootstrapFoundation: false,
        linkedInProductionBridge: "true",
      },
      {
        releaseSha,
        bootstrapFoundation: false,
        linkedInProductionBridge: true,
        outreachContractBridge: false,
      },
      { releaseSha, bootstrapFoundation: true, outreachContractBridge: true },
      {
        releaseSha,
        bootstrapFoundation: false,
        outreachContractBridge: "true",
      },
      { releaseSha, bootstrapFoundation: false, outreachContractBridge: null },
      {
        releaseSha,
        bootstrapFoundation: false,
        outreachContractBridge: true,
        candidateReviewContractBridge: false,
      },
      {
        releaseSha,
        bootstrapFoundation: true,
        candidateReviewContractBridge: true,
      },
      {
        releaseSha,
        bootstrapFoundation: false,
        candidateReviewContractBridge: "true",
      },
      {
        releaseSha,
        bootstrapFoundation: false,
        candidateReviewContractBridge: null,
      },
      {
        releaseSha,
        bootstrapFoundation: false,
        candidateReviewContractBridge: true,
        sourcingContractBridge: false,
      },
      { releaseSha, bootstrapFoundation: "false" },
      { releaseSha, bootstrapFoundation: null },
      { releaseSha: "main", bootstrapFoundation: false },
      { releaseSha, bootstrapFoundation: false, extra: true },
    ]) {
      const result = execute(request);
      assert.notEqual(result.status, 0);
      assert.equal(result.stdout, "");
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("releases only an immutable main commit that passed staging", () => {
  const authorization = step(
    "Authorize staged production release",
    "Check out repository",
  );
  assert.match(authorization, /GITHUB_EVENT_NAME.*push/u);
  assert.match(authorization, /GITHUB_REF.*refs\/heads\/production-release/u);
  assert.match(
    authorization,
    /RELEASE_BRANCH_BEFORE: \$\{\{ github[.]event[.]before \}\}/u,
  );
  assert.match(authorization, /merge-base --is-ancestor/u);
  assert.match(authorization, /git diff --name-only.*request_file/u);
  assert.match(authorization, /releaseSha.*bootstrapFoundation/su);
  assert.match(authorization, /\^\[0-9a-f\]\{40\}\$/u);
  assert.match(authorization, /production-release-ref[.]json/u);
  assert.match(authorization, /production-main-ref[.]json/u);
  assert.match(
    authorization,
    /--arg sha "\$\{GITHUB_SHA\}" '[.]object[.]sha == \$sha'/u,
  );
  assert.match(
    authorization,
    /--arg sha "\$\{RELEASE_SHA\}" '[.]object[.]sha == \$sha'/u,
  );
  assert.doesNotMatch(authorization, /\/compare\//u);
  assert.match(authorization, /STAGING_SUPABASE_PROJECT_REF/u);
  assert.match(
    authorization,
    /PRODUCTION_SUPABASE_PROJECT_REF.*!=.*STAGING_SUPABASE_PROJECT_REF/u,
  );
  assert.match(authorization, /environment=staging/u);
  assert.match(authorization, /deployments\/\$\{deployment_id\}\/statuses/u);
  assert.match(authorization, /[.]state == "success"/u);

  const checkout = step(
    "Check out repository",
    "Verify exact release checkout",
  );
  assert.match(
    checkout,
    /ref: \$\{\{ steps[.]authorize[.]outputs[.]release_sha \}\}/u,
  );
  assert.match(
    workflow,
    /- name: Check out reviewed release request[\s\S]*fetch-depth: 0[\s\S]*ref: \$\{\{ github[.]sha \}\}/u,
  );
  assert.ok(
    workflow.indexOf("- name: Authorize staged production release") <
      workflow.indexOf("- name: Check out repository"),
  );
  assert.ok(
    workflow.indexOf("- name: Verify exact release checkout") <
      workflow.indexOf("- name: Install dependencies"),
  );
  assert.doesNotMatch(workflow, /inputs[.](release_sha|bootstrap_foundation)/u);
});

test("withholds both Slack secrets unless client approval is enabled", () => {
  for (const [name, nextName, expectsSigningSecret] of [
    [
      "Preflight production release configuration",
      "Preflight production Inngest API",
      true,
    ],
    [
      "Deploy production workflow candidate",
      "Check production workflow candidate",
      true,
    ],
    [
      "Deploy production web candidate",
      "Check production web candidate liveness",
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
    if (name.startsWith("Deploy production web")) {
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
  const webDeployment = step(
    "Deploy production web candidate",
    "Check production web candidate liveness",
  );
  assert.doesNotMatch(webDeployment, /SLACK_CORE_MEMBER_USER_IDS/u);
});

test("passes the three core Slack members only to gated workflows", () => {
  for (const [name, nextName] of [
    [
      "Preflight production release configuration",
      "Preflight production Inngest API",
    ],
    [
      "Deploy production workflow candidate",
      "Check production workflow candidate",
    ],
  ] as const) {
    assert.match(
      step(name, nextName),
      /SLACK_CORE_MEMBER_USER_IDS: \$\{\{ vars[.]SLACK_CLIENT_APPROVAL_ENABLED == '1' && vars[.]SLACK_CORE_MEMBER_USER_IDS \|\| '' \}\}/u,
    );
  }
  assert.match(
    step(
      "Deploy production workflow candidate",
      "Check production workflow candidate",
    ),
    /--env="SLACK_CORE_MEMBER_USER_IDS=\$\{SLACK_CORE_MEMBER_USER_IDS\}"/u,
  );
  assert.doesNotMatch(
    step(
      "Deploy production web candidate",
      "Check production web candidate liveness",
    ),
    /SLACK_CORE_MEMBER_USER_IDS/u,
  );
});

test("migrates once before cutting over workflows and then web", () => {
  const orderedSteps = [
    "Preflight production release configuration",
    "Preflight production Inngest API",
    "Build production web candidate",
    "Retain production web candidate",
    "Build production workflow candidate",
    "Preflight serving web deployment compatibility",
    "Preflight serving workflow deployment compatibility",
    "Test database contracts in disposable local Supabase",
    "Provision hosted database",
    "Recheck serving web deployment after migration",
    "Recheck serving workflow deployment after migration",
    "Deploy production workflow candidate",
    "Check production workflow candidate",
    "Cut over production workflow project domain",
    "Sync and verify production workflow registry",
    "Run hosted infrastructure canary",
    "Restore production web candidate",
    "Deploy production web candidate",
    "Cut over production web project domain",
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
    workflow.match(/pnpm db:hosted:provision -- production/gu)?.length,
    3,
  );
});

test("runs production database contracts only on a disposable local database", () => {
  const setup = step(
    "Set up Docker for disposable database tests",
    "Preflight production release configuration",
  );
  const databaseTests = step(
    "Test database contracts in disposable local Supabase",
    "Provision hosted database",
  );
  assert.match(
    setup,
    /docker\/setup-docker-action@77e84dbf09b47d1e29270283c22f16145aa85ca1/u,
  );
  assert.match(databaseTests, /pnpm local:setup\s+pnpm db:test/u);
  assert.doesNotMatch(databaseTests, /DIRECT_URL|--db-url/u);
});

test("verifies staged production candidates before either canonical cutover", () => {
  const workflowDeploy = step(
    "Deploy production workflow candidate",
    "Check production workflow candidate",
  );
  const webDeploy = step(
    "Deploy production web candidate",
    "Check production web candidate liveness",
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
  assert.match(workflow, /production-workflows-before-cutover[.]json/u);
  assert.match(workflow, /production-web-before-cutover[.]json/u);
  assert.match(
    workflow,
    /https:\/\/provena-workflows-production[.]vercel[.]app/u,
  );
  assert.match(workflow, /https:\/\/provena-web-production[.]vercel[.]app/u);
  const workflowCutover = step(
    "Cut over production workflow project domain",
    "Check canonical production workflow",
  );
  const webCutover = step(
    "Cut over production web project domain",
    "Check canonical production web liveness",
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
    "Deploy production workflow candidate",
    "Check production workflow candidate",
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
    "TRIAGE_REPLY_SEND_ENABLED",
    "VERCEL_GIT_COMMIT_REF",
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
    "Build production web candidate",
    "Retain production web candidate",
  );
  assert.match(build, /NEXT_PUBLIC_APP_ENV: production/u);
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
    "Deploy production web candidate",
    "Check production web candidate liveness",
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
    "VERCEL_GIT_COMMIT_REF",
    "WORKFLOWS_INTERNAL_BASE_URL",
    "WORKFLOWS_ORIGIN",
  ]);
  assert.match(deployment, /SENTRY_DSN: \$\{\{ secrets[.]SENTRY_WEB_DSN \}\}/u);
  // Web calls a model for the agent chat turn only; the prompt row stays
  // inactive until an environment activates it.
  assert.match(
    deployment,
    /OPENAI_API_KEY: \$\{\{ secrets[.]OPENAI_API_KEY \}\}/u,
  );
  assert.match(
    deployment,
    /OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: \$\{\{ vars[.]SENTRY_WEB_OTLP_TRACES_ENDPOINT \}\}/u,
  );
  assert.match(
    deployment,
    /OTEL_EXPORTER_OTLP_HEADERS: \$\{\{ secrets[.]SENTRY_WEB_OTLP_HEADERS \}\}/u,
  );
  assert.doesNotMatch(deployment, /SENTRY_WORKFLOWS_(?:DSN|OTLP)/u);
  for (const gate of [
    "EXA_SEARCH_AVAILABLE",
    "SENDING_RELEASE_ENABLED",
    "SLACK_CLIENT_APPROVAL_ENABLED",
    "TRIAGE_INBOX_ENABLED",
    "TRIAGE_CLASSIFIER_ENABLED",
    "TRIAGE_REPLY_SEND_ENABLED",
    "AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED",
  ]) {
    assert.match(
      deployment,
      new RegExp(`${gate}: \\$\\{\\{ vars[.]${gate} \\}\\}`, "u"),
    );
  }
  assert.doesNotMatch(
    deployment,
    /--env="(?:DIRECT_URL|INNGEST_API_KEY|SENTRY_AUTH_TOKEN|SENTRY_ORG|SENTRY_PROJECT|VERCEL_TOKEN|WORKER_DATABASE_URL)=/u,
  );
});

test("builds workflow source maps without exposing release credentials", () => {
  const build = step(
    "Build production workflow candidate",
    "Capture canonical production web deployment",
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
    [
      "Deploy production workflow candidate",
      "Check production workflow candidate",
    ],
    [
      "Deploy production web candidate",
      "Check production web candidate liveness",
    ],
  ] as const) {
    const deployment = step(name, nextName);
    assert.doesNotMatch(
      deployment,
      /--env="(?:SENTRY_AUTH_TOKEN|SENTRY_ORG|SENTRY_PROJECT)=/u,
    );
  }
});

test("syncs the exact neutral registry and runs its hosted canary", () => {
  const candidate = step(
    "Check production workflow candidate",
    "Record production workflow candidate identity",
  );
  assert.match(candidate, /[.]env == null and/u);
  for (const [name, nextName] of [
    [
      "Deploy production workflow candidate",
      "Check production workflow candidate",
    ],
    [
      "Deploy production web candidate",
      "Check production web candidate liveness",
    ],
  ] as const) {
    assert.match(step(name, nextName), /--env="VERCEL_GIT_COMMIT_REF="/u);
  }
  const sync = step(
    "Sync and verify production workflow registry",
    "Run hosted infrastructure canary",
  );
  assert.match(sync, /INNGEST_API_KEY: \$\{\{ secrets[.]INNGEST_API_KEY \}\}/u);
  assert.match(sync, /test "\$\{INNGEST_ENVIRONMENT\}" = "production"/u);
  assert.doesNotMatch(workflow, /--header "X-Inngest-Env:/u);
  assert.match(sync, /v2\/apps\/provena-workflows\/syncs/u);
  assert.match(sync, /if sync_status="\$\(curl --silent --show-error/u);
  assert.match(sync, /--fail-with-body/u);
  assert.match(sync, /sync_status.*!= "200"/u);
  assert.match(sync, /Production Inngest app sync returned HTTP/u);
  assert.match(sync, /[.]errors\[\] \|/u);
  assert.match(sync, /\.data[.]functionCount == 132/u);
  assert.match(sync, /\([.]data[.]isArchived \/\/ false\) == false/u);
  assert.match(
    sync,
    /read-inngest-functions\.sh provena-workflows "\$\{functions_file\}"/u,
  );
  assert.doesNotMatch(sync, /functions\?limit=/u);
  assert.match(sync, /\([.]data \| length\) == 132/u);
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
  assert.match(sync, /\["stop-enrollment-v1", 2\]/u);
  assert.match(sync, /\["sweep-context-requests-v1", 1\]/u);
  assert.match(sync, /\["extract-context-item-v1", 1\]/u);
  assert.match(sync, /\["extract-context-item-v1-failure", 1\]/u);
  assert.match(sync, /\([.]page[.]hasMore \/\/ false\) == false/u);

  const canary = step(
    "Run hosted infrastructure canary",
    "Restore production web candidate",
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
    "Preflight production release configuration",
    "Preflight production Inngest API",
  );
  assert.match(
    preflight,
    /TRIAGE_INBOX_ENABLED: \$\{\{ vars[.]TRIAGE_INBOX_ENABLED \}\}/u,
  );
  assert.match(
    preflight,
    /EXA_SEARCH_AVAILABLE: \$\{\{ vars[.]EXA_SEARCH_AVAILABLE \}\}/u,
  );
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
    /loadHostedDatabaseProvisioningConfig\("production"\)/u,
  );
  assert.match(preflight, /parseWebServerEnv/u);
  assert.match(preflight, /parseWorkflowsEnv/u);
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
    workflow.indexOf("- name: Preflight production release configuration") <
      workflow.indexOf("- name: Provision hosted database"),
  );

  const inngestPreflight = step(
    "Preflight production Inngest API",
    "Capture canonical production web deployment",
  );
  assert.match(
    inngestPreflight,
    /test "\$\{INNGEST_ENVIRONMENT\}" = "production"/u,
  );
  assert.match(inngestPreflight, /v2\/apps\/provena-workflows/u);
  assert.match(inngestPreflight, /test "\$\{http_status\}" = "200"/u);
  assert.match(inngestPreflight, /[.]data[.]id == "provena-workflows"/u);
  assert.match(
    inngestPreflight,
    /read-inngest-functions\.sh provena-workflows "\$\{functions_file\}"/u,
  );
  assert.doesNotMatch(inngestPreflight, /functions\?limit=/u);
  assert.ok(
    workflow.indexOf("- name: Preflight production Inngest API") <
      workflow.indexOf("- name: Deploy production workflow candidate"),
  );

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
  assert.match(recovery, /production-inngest-recovery-sync[.]json/u);
  assert.match(
    recovery,
    /if \[\[ "\$\{recovery_failed\}" == "false" \]\]; then[\s\S]*Canonical deployment identities restored/u,
  );
  assert.match(recovery, /Automatic canonical recovery failed/u);

  const verificationStart = workflow.indexOf(
    "- name: Verify recovered production service",
  );
  assert.notEqual(verificationStart, -1);
  const verification = workflow.slice(verificationStart);
  assert.match(verification, /steps[.]recovery[.]outcome == 'success'/u);
  assert.match(verification, /PREVIOUS_WEB_DEPLOYMENT_ID/u);
  assert.match(verification, /RECOVERED_WORKFLOW_DEPLOYMENT_ID/u);
  assert.equal(verification.match(/\/api\/health/gu)?.length, 2);
  assert.equal(verification.match(/\/api\/ready/gu)?.length, 2);
  assert.match(verification, /\/api\/inngest/u);
  assert.match(
    verification,
    /legacy\)[\s\S]*--arg floor "\$\{TARGET_SCHEMA_MINIMUM_RUNTIME\}"[\s\S]*[.]schemaRevision == \$floor/u,
  );
  assert.match(
    verification,
    /--argjson require_sending_gates "\$\{RETAINED_WORKFLOW_CANDIDATE\}"/u,
  );
  assert.match(
    verification,
    /\(\$require_sending_gates \| not\)[\s\S]*"sendingReleaseEnabled",\s+"snd06InactiveCampaignEnabled"/u,
  );
  assert.match(verification, /[.]sendingReleaseEnabled \| type == "boolean"/u);
  assert.match(
    verification,
    /[.]snd06InactiveCampaignEnabled \| type == "boolean"/u,
  );
  assert.match(verification, /REGISTRY_RESYNCED/u);
  assert.match(verification, /200\|201\|202\|409/u);
  assert.match(verification, /\([.]data \| length\) == \$expected_count/u);
  assert.match(
    verification,
    /all\([.]data\[\]; \([.]isArchived \/\/ false\) == false\)/u,
  );
  assert.match(
    verification,
    /all\([.]data\[\]; \([.]isPaused \/\/ false\) == false\)/u,
  );
  assert.match(verification, /\["dispatch-outbox-v1",\s*2\]/u);
  assert.match(verification, /\["dispatch-a2-outbox-v1",\s*2\]/u);
  assert.match(verification, /\["dispatch-a3-company-brain-outbox-v1",\s*2\]/u);
  assert.match(verification, /\["generate-company-brain-v1",\s*1\]/u);
  assert.match(verification, /\["infrastructure-canary",\s*0\]/u);
  assert.match(verification, /\["join-ready-sending-mailboxes-v1",\s*1\]/u);
  assert.match(verification, /\["launch-campaign-v1",\s*1\]/u);
  assert.match(verification, /\["launch-campaign-v1-failure",\s*1\]/u);
  assert.match(verification, /\["setup-calcom-connection-v1",\s*2\]/u);
  assert.match(verification, /\["sync-google-calendar-v1",\s*1\]/u);
  assert.match(verification, /\["sweep-google-calendar-syncs-v1",\s*1\]/u);
  assert.match(verification, /\["renew-google-calendar-channels-v1",\s*1\]/u);
  assert.match(verification, /\["process-calcom-inbox-v1",\s*2\]/u);
  assert.match(verification, /\["reconcile-calcom-bookings-v1",\s*1\]/u);
  assert.match(verification, /\["notify-calcom-booking-v1",\s*2\]/u);
  assert.match(verification, /\["notify-landing-search-request-v1",\s*2\]/u);
  assert.match(verification, /\["raise-unbooked-candidate-tasks-v1",\s*1\]/u);
  assert.match(verification, /\["rank-role-target-companies-v1",\s*1\]/u);
  assert.match(verification, /\["notify-interested-reply-v1",\s*2\]/u);
  assert.match(verification, /\["notify-interested-reply-v1-failure",\s*1\]/u);
  assert.match(verification, /\["process-webhook-inbox-v1",\s*2\]/u);
  assert.match(verification, /\["provision-role-sending-v1",\s*2\]/u);
  assert.match(verification, /\["reconcile-provider-v1",\s*2\]/u);
  assert.match(verification, /\["recover-scoped-sending-stops-v1",\s*1\]/u);
  assert.match(verification, /\["redact-webhook-payloads-v1",\s*1\]/u);
  assert.match(verification, /\["release-sends-v1",\s*1\]/u);
  assert.match(verification, /\["stop-enrollment-v1",\s*2\]/u);
  assert.match(verification, /\([.]page[.]hasMore \/\/ false\) == false/u);
  assert.match(verification, /functions\/infrastructure-canary\/invoke/u);
  assert.match(verification, /[.]data[.]output == \{"status":"ok"\}/u);
  assert.match(verification, /[.]data[.]output == null/u);
});

test("recovers the exact serving workflow registry instead of forcing the new registry", () => {
  const preflight = step(
    "Preflight serving workflow deployment compatibility",
    "Provision hosted database",
  );
  assert.match(
    preflight,
    /previous_function_count="\$\(jq[\s\S]*\| [.]function_count/u,
  );
  assert.match(
    preflight,
    /read-inngest-functions\.sh provena-workflows "\$\{functions_file\}"/u,
  );
  assert.doesNotMatch(preflight, /functions[?]limit=/u);
  assert.match(preflight, /\. > 0 and \. <= 200 and floor == \./u);
  assert.match(
    preflight,
    /previous_registry_manifest="\$\(jq[\s\S]*\[[.]data\[\] \| \[[.]id, \([.]triggers \| length\)\]\] \| sort/u,
  );
  assert.match(preflight, /function_count=\$\{previous_function_count\}/u);
  assert.match(
    preflight,
    /registry_manifest=\$\{previous_registry_manifest\}/u,
  );
  assert.match(preflight, /function_count=0/u);
  assert.match(preflight, /registry_manifest=\[\]/u);

  const verification = workflow.slice(
    workflow.indexOf("- name: Verify recovered production service"),
  );
  assert.match(
    verification,
    /PREVIOUS_WORKFLOW_FUNCTION_COUNT: \$\{\{ steps[.]previous_workflows_readiness[.]outputs[.]function_count \}\}/u,
  );
  assert.match(
    verification,
    /PREVIOUS_WORKFLOW_REGISTRY_MANIFEST: \$\{\{ steps[.]previous_workflows_readiness[.]outputs[.]registry_manifest \}\}/u,
  );
  assert.match(
    verification,
    /recovered_workflow_function_count="\$\{PREVIOUS_WORKFLOW_FUNCTION_COUNT\}"/u,
  );
  assert.match(
    verification,
    /recovered_workflow_registry_manifest="\$\{PREVIOUS_WORKFLOW_REGISTRY_MANIFEST\}"/u,
  );
  assert.match(
    verification,
    /if \[\[ "\$\{RETAINED_WORKFLOW_CANDIDATE\}" == "true" \]\]; then[\s\S]*recovered_workflow_function_count=132[\s\S]*recovered_workflow_registry_manifest='\[\["accept-reply-v1",1\],\["accept-reply-v1-failure",1\],\["admit-linkedin-candidates-v1",2\],\["advance-autonomous-sourcing-personas-v1",2\],\["advance-autonomous-sourcing-v1",1\],\["backfill-market-headcount-v1",2\],\["backfill-market-headcount-v1-failure",1\],\["build-autonomous-sourcing-target-list-v1",1\],\["build-autonomous-sourcing-target-list-v1-failure",1\],\["build-context-brain-v1",3\],\["build-context-brain-v1-failure",1\],\["check-slack-channels-v1",2\],\["classify-reply-v1",1\],\["classify-reply-v1-failure",1\],\["compute-tenure-baselines-v1",1\],\["confirm-autonomous-sourcing-target-company-v1",1\],\["confirm-autonomous-sourcing-target-company-v1-failure",1\]/u,
  );
  const retainedManifestMatch = verification.match(
    /recovered_workflow_registry_manifest='([^']+)'/u,
  );
  assert.ok(retainedManifestMatch);
  const retainedManifest = JSON.parse(retainedManifestMatch[1] ?? "[]") as [
    string,
    number,
  ][];
  assert.equal(retainedManifest.length, 132);
  assert.deepEqual(
    retainedManifest.find(([name]) => name === "poll-linkedin-inbox-v1"),
    ["poll-linkedin-inbox-v1", 1],
  );
  assert.deepEqual(
    retainedManifest.find(([name]) => name === "process-linkedin-controls-v1"),
    ["process-linkedin-controls-v1", 1],
  );
  for (const id of [
    "admit-linkedin-candidates-v1",
    "prepare-linkedin-stage-v1",
    "request-linkedin-enrollment-stage-v1",
  ]) {
    assert.deepEqual(
      retainedManifest.find(([name]) => name === id),
      [id, 2],
    );
  }

  assert.equal(retainedManifest.length, 132);
  for (const id of [
    "estimate-candidate-compensation-v1",
    "estimate-candidate-compensation-v1-failure",
    "evaluate-sourcing-run-v1",
    "evaluate-sourcing-run-v1-failure",
    "execute-sourcing-scan-v1",
    "execute-sourcing-scan-v1-failure",
    "extract-context-item-v1",
    "extract-context-item-v1-failure",
    "redact-filtered-profile-snapshots-v1",
    "rescore-sourcing-run-v1",
    "rescore-sourcing-run-v1-failure",
    "research-market-news-v1",
    "research-market-news-v1-failure",
  ]) {
    assert.deepEqual(
      retainedManifest.find(([name]) => name === id),
      [id, 1],
    );
  }
  assert.deepEqual(
    retainedManifest.find(([id]) => id === "raise-pending-client-chases-v1"),
    ["raise-pending-client-chases-v1", 1],
  );
  assert.deepEqual(
    retainedManifest.find(([id]) => id === "sync-slack-threads-v1"),
    ["sync-slack-threads-v1", 1],
  );
  assert.deepEqual(
    retainedManifest.filter(([id]) =>
      [
        "execute-provider-command-v1",
        "execute-provider-command-v1-failure",
        "renew-sending-days-v1",
        "respond-sourcing-chat-v1",
        "respond-sourcing-chat-v1-failure",
        "run-autonomous-sourcing-cycle-v1",
        "run-autonomous-sourcing-cycle-v1-failure",
        "run-autonomous-sourcing-persona-cycle-v1",
        "run-autonomous-sourcing-persona-cycle-v1-failure",
      ].includes(id),
    ),
    [
      ["execute-provider-command-v1", 1],
      ["execute-provider-command-v1-failure", 1],
      ["renew-sending-days-v1", 1],
      ["respond-sourcing-chat-v1", 1],
      ["respond-sourcing-chat-v1-failure", 1],
      ["run-autonomous-sourcing-cycle-v1", 1],
      ["run-autonomous-sourcing-cycle-v1-failure", 1],
      ["run-autonomous-sourcing-persona-cycle-v1", 1],
      ["run-autonomous-sourcing-persona-cycle-v1-failure", 1],
    ],
  );
  assert.equal(
    retainedManifest.some(([id]) => id === "release-sends-v1"),
    true,
  );
  assert.equal(
    retainedManifest.some(([id]) => id === "dispatch-reply-handoffs-v1"),
    false,
  );
  assert.match(
    verification,
    /read-inngest-functions\.sh provena-workflows "\$\{functions_file\}"/u,
  );
  assert.doesNotMatch(verification, /functions[?]limit=/u);
  assert.match(
    verification,
    /--argjson expected_manifest "\$\{recovered_workflow_registry_manifest\}"/u,
  );
  assert.match(
    verification,
    /\(\[[.]data\[\] \| \[[.]id, \([.]triggers \| length\)\]\] \| sort\) == \$expected_manifest/u,
  );
});

test("allows only the two recorded liveness bootstraps", () => {
  assert.match(workflow, /VERCEL_WEB_BOOTSTRAP_DEPLOYMENT_ID/u);
  assert.match(workflow, /VERCEL_WORKFLOWS_BOOTSTRAP_DEPLOYMENT_ID/u);
  assert.equal(
    workflow.match(
      /\[\[ "\$\{BOOTSTRAP_FOUNDATION\}" == "true" \|\| "\$\{SOURCING_CONTRACT_BRIDGE\}" == "true" \]\]/gu,
    )?.length,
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
    "Preflight production release configuration",
    "Preflight production Inngest API",
  );
  const deployment = step(
    "Deploy production workflow candidate",
    "Check production workflow candidate",
  );
  for (const name of ["SENDING_AUTHORITY_POLICY", "SENDING_SCOPED_GRANT_ID"]) {
    assert.ok(preflight.includes(name + ": ${{ vars." + name + " }}"));
    assert.ok(deployment.includes(name + ": ${{ vars." + name + " }}"));
    assert.ok(deployment.includes(`--env="${name}=\${${name}}"`));
  }
  const web = step(
    "Deploy production web candidate",
    "Check production web candidate",
  );
  assert.doesNotMatch(web, /SENDING_AUTHORITY_POLICY|SENDING_SCOPED_GRANT_ID/u);
});

test("Member bootstrap uses the branch allowed by the production environment", () => {
  assert.match(memberBootstrapWorkflow, /environment: production/u);
  assert.match(
    memberBootstrapWorkflow,
    /GITHUB_REF.*refs\/heads\/production-release/u,
  );
  assert.doesNotMatch(
    memberBootstrapWorkflow,
    /GITHUB_REF.*refs\/heads\/main/u,
  );
});

test("chat rollout is a protected production dispatch with a closed action list", () => {
  assert.match(chatRolloutWorkflow, /on:\n {2}workflow_dispatch:/u);
  assert.doesNotMatch(
    chatRolloutWorkflow,
    /\n {2}(push|pull_request|schedule):/u,
  );
  assert.match(chatRolloutWorkflow, /environment: production/u);
  assert.match(
    chatRolloutWorkflow,
    /GITHUB_REF.*refs\/heads\/production-release/u,
  );
  assert.doesNotMatch(chatRolloutWorkflow, /GITHUB_REF.*refs\/heads\/main/u);
  assert.match(
    chatRolloutWorkflow,
    /test "\$\{CONFIRM_PRODUCTION_PROJECT_REF\}" = "\$\{PRODUCTION_SUPABASE_PROJECT_REF\}"/u,
  );
  assert.match(
    chatRolloutWorkflow,
    /group: production-chat-rollout\n\s+cancel-in-progress: false/u,
  );
  assert.match(
    chatRolloutWorkflow,
    /type: choice\n\s+options:\n\s+- counts\n\s+- enroll\n\s+- withdraw\n\s+- everyone\n\s+- pilot_only\n/u,
  );
  assert.match(chatRolloutWorkflow, /PROVENA_GITHUB_ENVIRONMENT: production/u);
  assert.match(
    chatRolloutWorkflow,
    /CHAT_PILOT_MEMBER_EMAILS: \$\{\{ secrets[.]CHAT_PILOT_MEMBER_EMAILS \}\}/u,
  );
  assert.doesNotMatch(chatRolloutWorkflow, /inputs[.](email|emails)/u);
});

test("chat rollout never interpolates an input into a script and counts around every change", () => {
  const scripts = [
    ...chatRolloutWorkflow.matchAll(/ {8}run: \|\n((?: {10}.*\n|\n)+)/gu),
  ].map((match) => match[1] ?? "");
  assert.equal(scripts.length, 3);
  for (const script of scripts) assert.doesNotMatch(script, /\$\{\{/u);
  const start = chatRolloutWorkflow.indexOf(
    "- name: Run the chosen chat rollout action",
  );
  const marker = "        run: |\n";
  const script = chatRolloutWorkflow
    .slice(chatRolloutWorkflow.indexOf(marker, start) + marker.length)
    .replace(/^ {10}/gmu, "");
  const root = mkdtempSync(path.join(tmpdir(), "provena-chat-rollout-"));
  const callsFile = path.join(root, "calls.txt");
  writeFileSync(
    path.join(root, "pnpm"),
    '#!/bin/sh\nprintf "%s\\n" "$*" >> "$CALLS_FILE"\n',
    { mode: 0o755 },
  );
  function run(
    action: string,
    emails = "",
  ): { calls: string[]; status: number | null } {
    writeFileSync(callsFile, "");
    const result = spawnSync("bash", ["-eu", "-c", script], {
      encoding: "utf8",
      env: {
        CALLS_FILE: callsFile,
        CHAT_PILOT_MEMBER_EMAILS: emails,
        CHAT_ROLLOUT_ACTION: action,
        PATH: `${root}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin`,
        RUNNER_TEMP: root,
      },
    });
    return {
      calls: readFileSync(callsFile, "utf8")
        .trimEnd()
        .split("\n")
        .filter(Boolean),
      status: result.status,
    };
  }
  try {
    const before = `db:sourcing-counts --environment production --write ${root}/sourcing-counts-before.json`;
    const after = `db:sourcing-counts --environment production --compare ${root}/sourcing-counts-before.json`;
    assert.deepEqual(run("counts"), {
      calls: ["db:sourcing-counts --environment production"],
      status: 0,
    });
    assert.deepEqual(run("everyone"), {
      calls: [
        before,
        "members:chat-rollout --environment production --everyone",
        after,
      ],
      status: 0,
    });
    assert.deepEqual(run("pilot_only"), {
      calls: [
        before,
        "members:chat-rollout --environment production --pilot-only",
        after,
      ],
      status: 0,
    });
    assert.deepEqual(
      run("enroll", "a@example.test\r\n  b@example.test  \n\n"),
      {
        calls: [
          before,
          "members:chat-pilot --email a@example.test --environment production --enroll",
          "members:chat-pilot --email b@example.test --environment production --enroll",
          after,
        ],
        status: 0,
      },
    );
    assert.deepEqual(run("withdraw", "a@example.test"), {
      calls: [
        before,
        "members:chat-pilot --email a@example.test --environment production --withdraw",
        after,
      ],
      status: 0,
    });
    for (const [action, emails] of [
      ["enroll", ""],
      ["withdraw", " \n\n"],
      ["rollback", ""],
      ["", ""],
    ] as const) {
      assert.deepEqual(run(action, emails), { calls: [], status: 1 });
    }
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("web deploy forwards reviewed gates and the gated Slack credentials", () => {
  const deployment = step(
    "Deploy production web candidate",
    "Check production web candidate liveness",
  );
  const marker = "        run: |\n";
  const start = deployment.indexOf(marker);
  assert.ok(start >= 0);
  const script = deployment.slice(start + marker.length);
  const root = mkdtempSync(path.join(tmpdir(), "provena-web-deploy-"));
  const argsFile = path.join(root, "arguments.txt");
  writeFileSync(
    path.join(root, "pnpm"),
    '#!/bin/sh\nprintf "%s\\n" "$@" > "$ARGUMENT_FILE"\nprintf "%s\\n" "https://synthetic.vercel.app"\n',
    { mode: 0o755 },
  );
  try {
    for (const gate of ["", "1", "true"]) {
      const environment = Object.fromEntries(
        [...script.matchAll(/\$\{([A-Z_]+)(?:%\/)?\}/gu)].map((match) => [
          match[1]!,
          "synthetic",
        ]),
      );
      const result = spawnSync("bash", ["-eu", "-c", script], {
        encoding: "utf8",
        env: {
          ...environment,
          PATH: `${root}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin`,
          ARGUMENT_FILE: argsFile,
          GITHUB_OUTPUT: path.join(root, "output.txt"),
          SENDING_RELEASE_ENABLED: gate,
          SLACK_CLIENT_APPROVAL_ENABLED: gate,
          SLACK_BOT_TOKEN: gate === "1" ? "synthetic-bot" : "",
          SLACK_SIGNING_SECRET: gate === "1" ? "synthetic-signing" : "",
        },
      });
      assert.equal(result.status, 0, result.stderr);
      const runtime = new Map(
        readFileSync(argsFile, "utf8")
          .trimEnd()
          .split("\n")
          .filter((arg) => arg.startsWith("--env="))
          .map((arg) => {
            const assignment = arg.slice("--env=".length);
            const split = assignment.indexOf("=");
            return [assignment.slice(0, split), assignment.slice(split + 1)];
          }),
      );
      assert.equal(runtime.get("SENDING_RELEASE_ENABLED"), gate);
      assert.equal(runtime.get("SLACK_CLIENT_APPROVAL_ENABLED"), gate);
      assert.equal(
        runtime.get("SLACK_BOT_TOKEN"),
        gate === "1" ? "synthetic-bot" : "",
      );
      assert.equal(
        runtime.get("SLACK_SIGNING_SECRET"),
        gate === "1" ? "synthetic-signing" : "",
      );
      assert.equal(runtime.has("SLACK_CORE_MEMBER_USER_IDS"), false);
      assert.equal(runtime.get("OPENAI_API_KEY"), "synthetic");
      assert.equal(runtime.has("INSTANTLY_API_KEY"), false);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("rollback admits supported web readiness formats and refuses invalid evidence", () => {
  const recovery = workflow.slice(
    workflow.indexOf("- name: Verify recovered production service"),
  );
  const start = recovery.indexOf('case "${PREVIOUS_WEB_FORMAT}" in');
  const end = recovery.indexOf("esac", start);
  assert.ok(start >= 0 && end > start);
  const script =
    'web_readiness_file="$READINESS_FILE"\nweb_readiness_status="$HTTP_STATUS"\n' +
    recovery.slice(start, end + "esac".length);
  const root = mkdtempSync(path.join(tmpdir(), "provena-web-recovery-"));
  const readinessFile = path.join(root, "readiness.json");
  const revision = "20261007000000";
  const window = {
    minimumRuntimeSchemaRevision: revision,
    runtimeMaximumSchemaRevision: revision,
    runtimeMinimumSchemaRevision: revision,
    schemaRevision: revision,
    status: "ready",
  };
  const execute = (format: string, response: unknown, httpStatus = "200") => {
    writeFileSync(readinessFile, JSON.stringify(response));
    return spawnSync("bash", ["-eu", "-c", script], {
      encoding: "utf8",
      env: {
        PATH: "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin",
        READINESS_FILE: readinessFile,
        HTTP_STATUS: httpStatus,
        PREVIOUS_WEB_FORMAT: format,
        PREVIOUS_WEB_RUNTIME_MAXIMUM: revision,
        PREVIOUS_WEB_RUNTIME_MINIMUM: revision,
        TARGET_SCHEMA_HEAD: revision,
        TARGET_SCHEMA_MINIMUM_RUNTIME: revision,
      },
    });
  };
  try {
    for (const [format, response, status] of [
      ["bootstrap", { reason: "initializing", status: "unavailable" }, "503"],
      ["legacy", { schemaRevision: revision, status: "ready" }, "200"],
      ["window", window, "200"],
    ] as const) {
      const result = execute(format, response, status);
      assert.equal(result.status, 0, result.stderr);
    }
    for (const sendingReleaseEnabled of [true, false]) {
      const sending = { ...window, sendingReleaseEnabled };
      assert.equal(execute("sending", sending).status, 0);
      for (const slackClientApprovalEnabled of [true, false]) {
        assert.equal(
          execute("slack", { ...sending, slackClientApprovalEnabled }).status,
          0,
        );
      }
    }
    const slack = {
      ...window,
      sendingReleaseEnabled: false,
      slackClientApprovalEnabled: true,
    };
    for (const response of [
      { ...window, sendingReleaseEnabled: false },
      { ...slack, sendingReleaseEnabled: "false" },
      { ...slack, slackClientApprovalEnabled: null },
      { ...slack, schemaRevision: "20261006000000" },
      { ...slack, runtimeMaximumSchemaRevision: "20261006000000" },
      { ...slack, status: "unavailable" },
      { ...slack, extra: true },
    ]) {
      assert.notEqual(execute("slack", response).status, 0);
    }
    assert.notEqual(execute("slack", slack, "503").status, 0);
    assert.notEqual(execute("future", slack).status, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("production applies exactly one provisioning path after its read-only maintenance preflight", () => {
  const preview = step(
    "Verify exact LinkedIn maintenance boundary",
    "Build production web candidate",
  );
  assert.match(preview, /--verify-\$\{REVIEWED_BRIDGE_MODE\}-bridge/u);
  assert.doesNotMatch(preview, /--apply-\$\{REVIEWED_BRIDGE_MODE\}-bridge/u);
  const apply = step(
    "Provision hosted database",
    "Recheck serving web deployment after migration",
  );
  assert.match(
    apply,
    /if \[\[ "\$\{SOURCING_CONTRACT_BRIDGE\}" == "true" \]\]; then[\s\S]+verifyLinkedInProductionMaintenance[\s\S]+pnpm db:hosted:provision -- production --apply-\$\{REVIEWED_BRIDGE_MODE\}-bridge\s+else\s+pnpm db:hosted:provision -- production\s+fi/u,
  );
});

test("candidate review operator window follows canonical readiness and precedes registry sync", () => {
  const wait = step(
    "Wait for candidate review operator unarchive",
    "Sync and verify production workflow registry",
  );
  assert.ok(
    workflow.indexOf("- name: Check canonical production workflow") <
      workflow.indexOf("- name: Wait for candidate review operator unarchive"),
  );
  assert.match(
    wait,
    /if: \$\{\{ steps[.]authorize[.]outputs[.]sourcing_contract_bridge == 'true' \}\}/u,
  );
  assert.match(wait, /deadline=\$\(\(SECONDS \+ 120\)\)/u);
  assert.match(wait, /attempt <= 60/u);
  assert.match(wait, /request_timeout > 10/u);
  assert.match(wait, /--max-time "\$\{request_timeout\}"/u);
  assert.doesNotMatch(wait, /--request|--data|PATCH|POST|DELETE/u);
});

test("operator wait reads exact active app evidence and fails closed at its polling bound", () => {
  const wait = step(
    "Wait for candidate review operator unarchive",
    "Sync and verify production workflow registry",
  );
  const marker = "        run: |\n";
  const script = wait.slice(wait.indexOf(marker) + marker.length);
  const root = mkdtempSync(path.join(tmpdir(), "provena-review-unarchive-"));
  const countFile = path.join(root, "count");
  const argumentsFile = path.join(root, "arguments");
  const sleepFile = path.join(root, "sleeps");
  writeFileSync(
    path.join(root, "sleep"),
    '#!/bin/sh\nprintf "%s\\n" "$1" >> "$SLEEP_FILE"\n',
    {
      mode: 0o755,
    },
  );
  writeFileSync(
    path.join(root, "curl"),
    `#!/bin/bash
set -eu
count=0
if [[ -f "$COUNT_FILE" ]]; then count="$(cat "$COUNT_FILE")"; fi
count=$((count + 1))
printf '%s' "$count" > "$COUNT_FILE"
printf '%s\\n' "$@" >> "$ARGUMENTS_FILE"
while (($#)); do
  if [[ "$1" == "--dump-header" ]]; then printf 'Retry-After: %s\\r\\n' "$RETRY_AFTER" > "$2"; shift;
  elif [[ "$1" == "--output" ]]; then output="$2"; shift; fi
  shift
done
if [[ "$MODE" != "fixed" && "$count" -ge 3 ]]; then
  printf '%s' '{"data":{"id":"provena-workflows","isArchived":false}}' > "$output"
else
  printf '%s' "$RESPONSE" > "$output"
fi
if [[ "$MODE" == "transport" && "$count" -lt 3 ]]; then echo "untrusted provider transport detail" >&2; exit 28; fi
if [[ "$MODE" != "fixed" && "$count" -ge 3 ]]; then
  printf '200'
else
  printf '%s' "$HTTP_STATUS"
fi
`,
    { mode: 0o755 },
  );
  const execute = (
    response: unknown,
    mode = "fixed",
    status = "200",
    retryAfter = "",
  ) => {
    rmSync(countFile, { force: true });
    writeFileSync(argumentsFile, "");
    writeFileSync(sleepFile, "");
    return spawnSync("bash", ["-eu", "-c", script], {
      encoding: "utf8",
      timeout: 10_000,
      env: {
        PATH: `${root}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin`,
        RUNNER_TEMP: root,
        COUNT_FILE: countFile,
        ARGUMENTS_FILE: argumentsFile,
        SLEEP_FILE: sleepFile,
        RETRY_AFTER: retryAfter,
        INNGEST_API_KEY: "synthetic",
        INNGEST_ENVIRONMENT: "production",
        MODE: mode,
        RESPONSE: JSON.stringify(response),
        HTTP_STATUS: status,
      },
    });
  };
  const archived = { data: { id: "provena-workflows", isArchived: true } };
  try {
    assert.equal(execute(archived, "active").status, 0);
    assert.equal(readFileSync(countFile, "utf8"), "3");
    const args = readFileSync(argumentsFile, "utf8");
    assert.equal(
      args.split("https://api.inngest.com/v2/apps/provena-workflows").length -
        1,
      3,
    );
    assert.doesNotMatch(args, /--request|--data/u);
    for (const response of [
      { data: { id: "provena-workflows", isArchived: false } },
      { data: { id: "provena-workflows" } },
    ]) {
      assert.equal(execute(response).status, 0);
      assert.equal(readFileSync(countFile, "utf8"), "1");
    }
    assert.notEqual(execute(archived).status, 0);
    assert.equal(readFileSync(countFile, "utf8"), "60");
    for (const response of [
      { data: { id: "another-app", isArchived: false } },
      { data: { id: "provena-workflows", isArchived: null } },
      { data: { id: "provena-workflows", isArchived: "false" } },
      null,
    ]) {
      assert.notEqual(execute(response).status, 0);
      assert.equal(readFileSync(countFile, "utf8"), "1");
    }
    for (const status of ["429", "500", "502", "503", "504"]) {
      assert.equal(execute(archived, "transient", status).status, 0);
      assert.equal(readFileSync(countFile, "utf8"), "3");
      assert.notEqual(execute(archived, "fixed", status).status, 0);
      assert.equal(readFileSync(countFile, "utf8"), "60");
    }
    const transport = execute(archived, "transport");
    assert.equal(transport.status, 0);
    assert.doesNotMatch(
      transport.stderr,
      /untrusted provider transport detail/u,
    );
    assert.match(transport.stderr, /reason=transport_failed/u);
    assert.equal(execute(archived, "transient", "429", "9").status, 0);
    assert.equal(readFileSync(sleepFile, "utf8"), "9\n9\n");
    assert.equal(
      execute(archived, "transient", "429", "999999999999999999999").status,
      0,
    );
    const delays = readFileSync(sleepFile, "utf8")
      .trim()
      .split("\n")
      .map(Number);
    assert.equal(delays.length, 2);
    assert.ok(delays.every((delay) => delay > 0 && delay <= 120));
    for (const status of ["400", "401", "403", "404"]) {
      const result = execute(archived, "fixed", status);
      assert.notEqual(result.status, 0);
      assert.equal(readFileSync(countFile, "utf8"), "1");
      assert.match(result.stderr, new RegExp(`http_status=${status}`));
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
