import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  runProductionSendingCredentialVerification,
  type ProductionSendingCredentialReceipt,
} from "./production-sending-credential.js";
import {
  parseProductionSendingAuthorityRequest,
  type ProductionSendingAuthorityInput,
} from "./production-sending-authority.js";
import { loadSendingReleaseAuthorityConfig } from "./sending-release-authority.js";

const workspace = "00000000-0000-4000-8000-000000000001";
const key = "synthetic-production-credential";
const observedAt = "2026-10-20T01:00:00.000Z";
const input = {
  operation: "verify-credential",
  requestJson: JSON.stringify({ providerWorkspaceKey: workspace }),
  instantlyApiKey: key,
};

function harness(
  fetchApi: typeof fetch = async () => Response.json({ id: workspace }),
) {
  const receipts: ProductionSendingCredentialReceipt[] = [];
  const output: string[] = [];
  const errors: string[] = [];
  const calls: Request[] = [];
  let loads = 0;
  return {
    receipts,
    output,
    errors,
    calls,
    loads: () => loads,
    dependencies: {
      loadConfig: () => {
        loads++;
      },
      fetchApi: (async (url, init) => {
        assert.equal(
          loads,
          1,
          "source and target validation precede the provider call",
        );
        calls.push(new Request(url, init));
        return fetchApi(url, init);
      }) satisfies typeof fetch,
      writeReceipt: async (receipt: ProductionSendingCredentialReceipt) => {
        receipts.push(receipt);
      },
      now: () => new Date(observedAt),
      stdout: (value: string) => {
        output.push(value);
      },
      stderr: (value: string) => {
        errors.push(value);
      },
    },
  };
}

test("credential identity uses a single fixed read and emits only the reviewed binding privately", async () => {
  const h = harness(async () =>
    Response.json({ id: workspace, name: "private provider name" }),
  );
  assert.equal(
    await runProductionSendingCredentialVerification(input, h.dependencies),
    0,
  );
  assert.equal(h.calls.length, 1);
  const request = h.calls[0]!;
  assert.equal(
    request.url,
    "https://api.instantly.ai/api/v2/workspaces/current",
  );
  assert.equal(request.method, "GET");
  assert.equal(request.redirect, "error");
  assert.equal(request.body, null);
  assert.equal(request.headers.get("authorization"), `Bearer ${key}`);
  assert.equal(request.signal.aborted, false);
  assert.deepEqual(h.receipts, [
    {
      schemaVersion: 1,
      providerWorkspaceKey: workspace,
      providerCredentialDigest: `sha256:${createHash("sha256").update(key).digest("hex")}`,
      observedAt,
    },
  ]);
  assert.deepEqual(h.output, [
    '{"operation":"verify-credential","outcome":"verified"}\n',
  ]);
  assert.deepEqual(h.errors, []);
  assert.ok(!JSON.stringify(h.receipts).includes(key));
  assert.ok(!JSON.stringify(h.receipts).includes("private provider name"));
});

test("identity hashes and authenticates with the trimmed credential used by the workflow runtime", async () => {
  const h = harness();
  assert.equal(
    await runProductionSendingCredentialVerification(
      {
        ...input,
        instantlyApiKey: `  ${key}\n`,
      },
      h.dependencies,
    ),
    0,
  );
  assert.equal(h.calls[0]?.headers.get("authorization"), `Bearer ${key}`);
  assert.equal(
    h.receipts[0]?.providerCredentialDigest,
    `sha256:${createHash("sha256").update(key).digest("hex")}`,
  );
});

test("invalid identity requests and missing credentials cannot reach the provider", async () => {
  const cases: [string, Partial<ProductionSendingAuthorityInput>][] = [
    ...[
      undefined,
      "",
      "{",
      "null",
      "[]",
      "{}",
      JSON.stringify({ providerWorkspaceKey: "bad" }),
      JSON.stringify({ providerWorkspaceKey: workspace, credential: key }),
      " ".repeat(16_385) + input.requestJson,
    ].map((requestJson): [string, Partial<ProductionSendingAuthorityInput>] => [
      "request-validation",
      { requestJson },
    ]),
    ["request-validation", { operation: "authorize" }],
    ["credential-presence", { instantlyApiKey: undefined }],
    ["credential-presence", { instantlyApiKey: " " }],
  ];
  for (const [stage, override] of cases) {
    const h = harness();
    assert.equal(
      await runProductionSendingCredentialVerification(
        { ...input, ...override },
        h.dependencies,
      ),
      1,
    );
    assert.equal(h.loads(), 0);
    assert.deepEqual(h.calls, []);
    assert.deepEqual(h.receipts, []);
    assert.deepEqual(h.output, []);
    assert.deepEqual(h.errors, [
      `Production sending credential verification failed. stage=${stage}\n`,
    ]);
  }
});

test("mutable source or mismatched production targets refuse before any provider access", async () => {
  const source = "a".repeat(40);
  const production = "p".repeat(20);
  const environment = {
    DIRECT_URL: `postgresql://postgres:synthetic@db.${production}.supabase.co:5432/postgres?sslmode=require`,
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REPOSITORY: "provena-eng/provena-os",
    GITHUB_SHA: source,
    GITHUB_REF: `refs/heads/release-candidate/${source}`,
    PROVENA_GITHUB_ENVIRONMENT: "production",
    PRODUCTION_SUPABASE_PROJECT_REF: production,
    STAGING_SUPABASE_PROJECT_REF: "s".repeat(20),
    SUPABASE_PROJECT_REF: production,
    SUPABASE_REGION: "us-east-1",
  };
  assert.equal(
    loadSendingReleaseAuthorityConfig("production", environment).environment,
    "production",
  );
  for (const override of [
    { GITHUB_REF: "refs/heads/main" },
    { GITHUB_SHA: "b".repeat(40) },
    { SUPABASE_PROJECT_REF: "s".repeat(20) },
    { GITHUB_REPOSITORY: "other/repository" },
  ]) {
    const h = harness();
    assert.equal(
      await runProductionSendingCredentialVerification(input, {
        ...h.dependencies,
        loadConfig: () => {
          loadSendingReleaseAuthorityConfig("production", {
            ...environment,
            ...override,
          });
        },
      }),
      1,
    );
    assert.deepEqual(h.calls, []);
    assert.deepEqual(h.receipts, []);
    assert.deepEqual(h.output, []);
    assert.deepEqual(h.errors, [
      "Production sending credential verification failed. stage=runtime-config\n",
    ]);
  }
});

test("workspace mismatch and provider failures never produce a binding or retry", async () => {
  const failures: (() => Promise<Response>)[] = [
    async () => Response.json({ id: "00000000-0000-4000-8000-000000000002" }),
    async () => new Response(key, { status: 401 }),
    async () => new Response(key, { status: 429 }),
    async () => new Response(null, { status: 204 }),
    async () => new Response("malformed private provider body"),
    async () => Response.json({ id: "invalid" }),
    async () => Response.json({ name: "private provider name" }),
    async () => Response.json({ id: workspace, name: "x".repeat(65536) }),
    async () => {
      throw new Error(key);
    },
    async () => {
      throw new DOMException(key, "TimeoutError");
    },
  ];
  for (const failure of failures) {
    const h = harness(failure);
    assert.equal(
      await runProductionSendingCredentialVerification(input, h.dependencies),
      1,
    );
    assert.equal(h.calls.length, 1);
    assert.deepEqual(h.receipts, []);
    assert.deepEqual(h.output, []);
    assert.deepEqual(h.errors, [
      "Production sending credential verification failed. stage=provider-workspace\n",
    ]);
  }
});

test("a receipt write failure cannot report a verified credential", async () => {
  const h = harness();
  assert.equal(
    await runProductionSendingCredentialVerification(input, {
      ...h.dependencies,
      writeReceipt: async () => {
        throw new Error(key);
      },
    }),
    1,
  );
  assert.deepEqual(h.output, []);
  assert.deepEqual(h.errors, [
    "Production sending credential verification failed. stage=binding-output\n",
  ]);
});

test("the identity operation cannot select a database mutation and retains only its bounded receipt", () => {
  assert.equal(
    parseProductionSendingAuthorityRequest(input.operation, input.requestJson),
    null,
  );
  const workflow = readFileSync(
    new URL(
      "../../.github/workflows/production-sending-authority.yml",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(
    workflow,
    /name: Verify production credential identity\n\s+if: inputs.operation == 'verify-credential'/,
  );
  assert.match(
    workflow,
    /name: Retain credential identity receipt without the credential\n\s+if: inputs.operation == 'verify-credential'/,
  );
  assert.match(
    workflow,
    /name: Apply the reviewed authority operation\n\s+if: inputs.operation != 'verify-credential'/,
  );
  assert.match(
    workflow,
    /path: \$\{\{ runner.temp \}\}\/production-sending-credential-binding.json\n\s+if-no-files-found: error\n\s+retention-days: 1/,
  );
  const cli = readFileSync(
    new URL("./production-sending-credential.ts", import.meta.url),
    "utf8",
  );
  assert.match(cli, /flag: "wx",\n\s+mode: 0o600/);
  assert.doesNotMatch(
    cli,
    /executeSendingReleaseAuthorityOperation|new Client|\.query\(/,
  );
});
