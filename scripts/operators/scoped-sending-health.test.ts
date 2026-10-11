import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  parseScopedSendingHealthRequest,
  validateScopedSendingHealthEnvironment,
} from "./scoped-sending-health.js";

const id = "85000000-0000-4000-8000-000000000001";
const request = {
  projectRef: "awlmdhtbmdygijyshhyp",
  campaignId: id,
  sendingInboxId: id,
  providerConnectionId: id,
  providerWorkspaceKey: "synthetic",
  providerCredentialSha256: `sha256:${"a".repeat(64)}`,
  actorMemberId: id,
  actorAuthUserId: id,
  correlationId: id,
};
const directUrl = `postgresql://postgres:synthetic@db.${request.projectRef}.supabase.co:5432/postgres?sslmode=require`;
test("requires exact reviewed identities and rejects supplied observations", () => {
  assert.deepEqual(parseScopedSendingHealthRequest(request), request);
  for (const patch of [
    { projectRef: "wrong" },
    { campaignId: "wrong" },
    { providerWorkspaceKey: "" },
    { providerCredentialSha256: "secret" },
    { status: "connected" },
    { observedAt: "2026-01-01T00:00:00Z" },
  ])
    assert.equal(
      parseScopedSendingHealthRequest({ ...request, ...patch }),
      null,
    );
});
test("manual main staging keeps provider gates closed while allowing normal web intent", () => {
  const env = {
    apiKey: "synthetic",
    projectRef: request.projectRef,
    region: "us-east-1",
    directUrl,
    githubActions: "true",
    githubEventName: "workflow_dispatch",
    githubRef: "refs/heads/main",
    githubRepository: "provena-eng/provena-os",
    githubEnvironment: "staging",
    positiveGates: ["0", "0", "0", "0"],
  };
  assert.deepEqual(validateScopedSendingHealthEnvironment(env), {
    apiKey: "synthetic",
    projectRef: request.projectRef,
    environment: "staging",
    directUrl,
  });
  assert.deepEqual(
    validateScopedSendingHealthEnvironment({
      ...env,
      positiveGates: ["0", "1", "0", "0"],
    }),
    {
      apiKey: "synthetic",
      projectRef: request.projectRef,
      environment: "staging",
      directUrl,
    },
  );
  for (const patch of [
    { apiKey: "" },
    { githubEnvironment: "production" },
    { githubRef: "refs/heads/feature" },
    { githubEventName: "push" },
    { githubActions: "false" },
    { githubRepository: "other/repo" },
    { region: "us-west-1" },
    { directUrl: undefined },
    {
      projectRef: "abcdefghijklmnopqrst",
      directUrl:
        "postgresql://postgres:synthetic@db.abcdefghijklmnopqrst.supabase.co:5432/postgres?sslmode=require",
    },
    ...[
      directUrl.replace(":5432", ":6543"),
      directUrl.replace("postgres:synthetic", "provena_worker_login:synthetic"),
      directUrl.replace("db.awlmdhtbmdygijyshhyp.supabase.co", "localhost"),
      directUrl.replace(
        "db.awlmdhtbmdygijyshhyp.supabase.co",
        "db.abcdefghijklmnopqrst.supabase.co",
      ),
      directUrl.replace("/postgres?", "/other?"),
      directUrl.replace("postgresql:", "https:"),
      directUrl.replace("sslmode=require", "sslmode=disable"),
      directUrl.replace("sslmode=require", "sslmode=allow"),
      directUrl.replace("sslmode=require", "sslmode=require&sslmode=disable"),
      directUrl.replace(
        "sslmode=require",
        "sslmode=require&sslrootcert=/tmp/other",
      ),
      directUrl.replace("?sslmode=require", ""),
      directUrl + "#other",
      "postgresql://postgres.abcdefghijklmnopqrst:synthetic@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require",
    ].map((directUrl) => ({ directUrl })),
    ...env.positiveGates.flatMap((_, index) =>
      index === 1
        ? []
        : [
            {
              positiveGates: env.positiveGates.map((value, i) =>
                i === index ? "1" : value,
              ),
            },
          ],
    ),
    { positiveGates: ["garbage", "0", "0", "0"] },
  ])
    assert.throws(() =>
      validateScopedSendingHealthEnvironment({ ...env, ...patch }),
    );
  for (const url of [
    directUrl.replace("sslmode=require", "sslmode=verify-full"),
    directUrl.replace("sslmode=require", "sslmode=verify-ca"),
    `postgresql://postgres.${request.projectRef}:synthetic@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`,
  ])
    assert.equal(
      validateScopedSendingHealthEnvironment({ ...env, directUrl: url })
        .directUrl,
      url,
    );
});
test("actual Instantly adapter proves one GET, failure projection and post-await refusal without network", () => {
  const child = spawnSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      fileURLToPath(
        new URL("./scoped-sending-health-cases.ts", import.meta.url),
      ),
    ],
    {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      env: { NODE_OPTIONS: "" },
      encoding: "utf8",
      timeout: 15000,
    },
  );
  assert.equal(child.error, undefined);
  assert.equal(child.status, 0, child.stderr || child.stdout);
  assert.equal(child.stdout, "");
});
test("manual workflow archives/drains and checks main before a separately scoped credential read", () => {
  const workflow = readFileSync(
    new URL(
      "../../.github/workflows/scoped-sending-health.yml",
      import.meta.url,
    ),
    "utf8",
  );
  for (const expected of [
    "environment: staging",
    "group: release-lane",
    "queue: max",
    'test "$WORKERS_DRAINED" = true',
    ".data.isArchived == true",
    '["CI", "Database"]',
    "--conditions=react-server",
    "--environment staging",
    "INSTANTLY_API_KEY: ${{ secrets.INSTANTLY_API_KEY }}",
  ])
    assert.ok(workflow.includes(expected), expected);
  assert.equal(workflow.includes("pull_request"), false);
  assert.equal(workflow.includes("upload-artifact"), false);
  assert.equal(workflow.includes("PRODUCTION_SUPABASE_PROJECT_REF"), false);
  assert.equal(workflow.includes("STAGING_SUPABASE_PROJECT_REF"), false);
});
