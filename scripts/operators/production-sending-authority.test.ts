import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import test from "node:test";
import {
  parseProductionSendingAuthorityRequest,
  runProductionSendingAuthority,
} from "./production-sending-authority.js";
import type { SendingReleaseAuthorityArguments } from "./sending-release-authority.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const apiKey = "synthetic-provider-key";
const common = { actorMemberId: id(1), correlationId: id(2) };
const evidence = {
  ...common,
  providerConnectionId: id(3),
  providerWorkspaceKey: "synthetic-workspace",
  providerCredentialDigest: `sha256:${createHash("sha256").update(apiKey).digest("hex")}`,
  evidenceDigest: `sha256:${"a".repeat(64)}`,
  observedAt: "2026-10-19T10:00:00Z",
  validUntil: "2026-11-19T10:00:00Z",
};
const authorization = {
  ...common,
  capabilityEvidenceId: id(4),
  reason: "Reviewed synthetic window",
  validFrom: "2026-10-19T10:00:00Z",
  validUntil: "2026-10-20T10:00:00Z",
  idempotencyKey: id(5),
};
const revocation = {
  ...common,
  authorizationId: id(6),
  reason: "Stop the synthetic window",
  idempotencyKey: id(7),
};

test("strict requests select only the existing production authority operations", () => {
  for (const [operation, request] of [
    ["record-capability", evidence],
    ["authorize", authorization],
    ["revoke", revocation],
  ] as const) {
    assert.deepEqual(
      parseProductionSendingAuthorityRequest(
        operation,
        JSON.stringify(request),
      ),
      {
        operation,
        environment: "production",
        ...request,
      },
    );
    assert.equal(
      parseProductionSendingAuthorityRequest(
        operation,
        JSON.stringify({ ...request, environment: "local" }),
      ),
      null,
    );
    assert.equal(
      parseProductionSendingAuthorityRequest(
        operation,
        JSON.stringify({ ...request, actorMemberId: null }),
      ),
      null,
    );
  }
  for (const raw of [
    undefined,
    "",
    "{",
    "null",
    "[]",
    "{}",
    "x".repeat(16_385),
  ])
    assert.equal(
      parseProductionSendingAuthorityRequest("authorize", raw),
      null,
    );
  assert.equal(
    parseProductionSendingAuthorityRequest(
      "launch",
      JSON.stringify(authorization),
    ),
    null,
  );
  assert.equal(
    parseProductionSendingAuthorityRequest(
      "authorize",
      JSON.stringify({ ...authorization, capabilityEvidenceId: "bad" }),
    ),
    null,
  );
});

test("production requests require explicit never and reject omitted or null expiry", () => {
  for (const [operation, request] of [
    ["record-capability", evidence],
    ["authorize", authorization],
  ] as const) {
    assert.deepEqual(
      parseProductionSendingAuthorityRequest(
        operation,
        JSON.stringify({ ...request, validUntil: "never" }),
      ),
      { ...request, operation, environment: "production", validUntil: null },
    );
    for (const validUntil of [null, undefined, "", "null", "infinity"]) {
      assert.equal(
        parseProductionSendingAuthorityRequest(
          operation,
          JSON.stringify({ ...request, validUntil }),
        ),
        null,
      );
    }
  }
});

function harness() {
  const calls: SendingReleaseAuthorityArguments[] = [];
  const output: string[] = [];
  const errors: string[] = [];
  let loads = 0;
  return {
    calls,
    output,
    errors,
    loads: () => loads,
    dependencies: {
      loadConfig: () => {
        loads++;
        return {
          environment: "production" as const,
          directUrl: "synthetic-unused",
        };
      },
      execute: async (
        _config: unknown,
        request: SendingReleaseAuthorityArguments,
      ) => {
        calls.push(request);
        return {
          operation: "record-capability" as const,
          outcome: "recorded" as const,
          evidenceId: id(4),
        };
      },
      stdout: (value: string) => {
        output.push(value);
      },
      stderr: (value: string) => {
        errors.push(value);
      },
    },
  };
}

test("recording evidence requires reviewed proof and the exact configured credential", async () => {
  for (const [stage, input] of [
    ["evidence-review", { reviewedEvidence: "false", instantlyApiKey: apiKey }],
    [
      "credential-binding",
      { reviewedEvidence: "true", instantlyApiKey: "wrong-key" },
    ],
    ["credential-presence", { reviewedEvidence: "true" }],
    ["credential-presence", { reviewedEvidence: "true", instantlyApiKey: "" }],
  ] as const) {
    const h = harness();
    assert.equal(
      await runProductionSendingAuthority(
        {
          operation: "record-capability",
          requestJson: JSON.stringify(evidence),
          ...input,
        },
        h.dependencies,
      ),
      1,
    );
    assert.equal(h.loads(), 0);
    assert.equal(h.calls.length, 0);
    assert.deepEqual(h.output, []);
    assert.deepEqual(h.errors, [
      `Production sending authority operation failed. stage=${stage}\n`,
    ]);
  }
  const h = harness();
  assert.equal(
    await runProductionSendingAuthority(
      {
        operation: "record-capability",
        requestJson: JSON.stringify(evidence),
        reviewedEvidence: "true",
        instantlyApiKey: apiKey,
      },
      h.dependencies,
    ),
    0,
  );
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.operation, "record-capability");
  assert.ok(!h.output.join("").includes(apiKey));
  assert.ok(!h.output.join("").includes(evidence.providerCredentialDigest));
});

test("evidence binding uses the same trimmed credential as the worker configuration", async () => {
  const h = harness();
  assert.equal(
    await runProductionSendingAuthority(
      {
        operation: "record-capability",
        requestJson: JSON.stringify(evidence),
        reviewedEvidence: "true",
        instantlyApiKey: `  ${apiKey}\n`,
      },
      h.dependencies,
    ),
    0,
  );
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.operation, "record-capability");
});

test("authorization and revocation do not require a working provider credential or create evidence", async () => {
  for (const [operation, request] of [
    ["authorize", authorization],
    ["revoke", revocation],
  ] as const) {
    const h = harness();
    assert.equal(
      await runProductionSendingAuthority(
        { operation, requestJson: JSON.stringify(request) },
        h.dependencies,
      ),
      0,
    );
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0]?.operation, operation);
  }
});

test("target refusal and database failure remain sanitized", async () => {
  for (const [boundary, stage] of [
    ["loadConfig", "runtime-config"],
    ["execute", "database-operation"],
  ] as const) {
    const h = harness();
    const deps = {
      ...h.dependencies,
      [boundary]: () => {
        throw new Error("private provider data");
      },
    };
    assert.equal(
      await runProductionSendingAuthority(
        { operation: "authorize", requestJson: JSON.stringify(authorization) },
        deps,
      ),
      1,
    );
    assert.deepEqual(h.errors, [
      `Production sending authority operation failed. stage=${stage}\n`,
    ]);
    assert.deepEqual(h.output, []);
  }
});

test("the protected workflow separates new authority from emergency revocation and never interpolates request JSON into shell", () => {
  const workflow = readFileSync(
    new URL(
      "../../.github/workflows/production-sending-authority.yml",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(workflow, /environment: production/);
  assert.match(workflow, /needs: verify-source/);
  assert.match(workflow, /fetch-depth: 0/);
  assert.match(workflow, /git merge-base --is-ancestor/);
  assert.match(workflow, /refs\/heads\/release-candidate\/\$\{GITHUB_SHA\}/);
  assert.doesNotMatch(workflow, /test "\$GITHUB_REF" = refs\/heads\/main/);
  assert.match(
    workflow,
    /test "\$CONFIRM_PRODUCTION_PROJECT_REF" = "\$PRODUCTION_SUPABASE_PROJECT_REF"/,
  );
  assert.match(workflow, /\["CI", "Database"\]/);
  assert.match(
    workflow,
    /name: Require successful main for new authority\n\s+if: inputs.operation != 'revoke'/,
  );
  assert.match(
    workflow,
    /name: Require an unheld or paused blocked release lane\n\s+if: inputs.operation != 'revoke'/,
  );
  assert.match(
    workflow,
    /inputs.operation == 'revoke' && 'production-sending-revocation'/,
  );
  assert.match(
    workflow,
    /PROVENA_SENDING_AUTHORITY_REQUEST: \$\{\{ inputs.request_json \}\}/,
  );
  assert.match(workflow, /default: false\n\s+type: boolean/);
  assert.match(workflow, /persist-credentials: false/);
  assert.doesNotMatch(workflow, /(?:run:|printf|node .*).*\$\{\{ inputs\./);
  assert.doesNotMatch(
    workflow,
    /SENDING_RELEASE_ENABLED:|INSTANTLY_PROVIDER_EXECUTION_ENABLED:/,
  );
});

test("source preflight refuses unmerged commits and branch or checkout drift before production access", () => {
  const workflow = readFileSync(
    new URL(
      "../../.github/workflows/production-sending-authority.yml",
      import.meta.url,
    ),
    "utf8",
  );
  const preflight = workflow.split("  manage:\n")[0];
  assert.ok(preflight);
  assert.doesNotMatch(preflight, /environment:|secrets[.]/);
  const script = preflight.split("        run: |\n")[1];
  assert.ok(script);
  const source = "a".repeat(40);
  const invocation = {
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REPOSITORY: "provena-eng/provena-os",
    GITHUB_SHA: source,
    GITHUB_REF: `refs/heads/release-candidate/${source}`,
    TEST_CHECKOUT_SHA: source,
    TEST_MERGED: "0",
  };
  function check(overrides: Partial<typeof invocation>) {
    return spawnSync(
      "bash",
      [
        "-euc",
        `
      git() {
        case "$1" in
          rev-parse) printf '%s' "$TEST_CHECKOUT_SHA" ;;
          merge-base) test "$2" = --is-ancestor; test "$3" = "$GITHUB_SHA"; test "$4" = refs/remotes/origin/main; return "$TEST_MERGED" ;;
          *) return 1 ;;
        esac
      }
      ${script}
    `,
      ],
      { env: { ...invocation, ...overrides }, encoding: "utf8" },
    ).status;
  }
  assert.equal(check({}), 0);
  for (const invalid of [
    { GITHUB_REF: "refs/heads/main" },
    { GITHUB_REF: `refs/heads/release-candidate/${"b".repeat(40)}` },
    { GITHUB_SHA: "malformed" },
    { TEST_CHECKOUT_SHA: "b".repeat(40) },
    { TEST_MERGED: "1" },
    { GITHUB_EVENT_NAME: "push" },
    { GITHUB_REPOSITORY: "other/repository" },
  ])
    assert.notEqual(check(invalid), 0);
});

test("invalid requests report only their fixed failure stage", async () => {
  const h = harness();
  assert.equal(
    await runProductionSendingAuthority(
      { operation: "authorize", requestJson: "private invalid request" },
      h.dependencies,
    ),
    1,
  );
  assert.equal(h.loads(), 0);
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.output, []);
  assert.deepEqual(h.errors, [
    "Production sending authority operation failed. stage=request-validation\n",
  ]);
});
