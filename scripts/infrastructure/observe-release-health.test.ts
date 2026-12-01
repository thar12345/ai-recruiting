import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const probe = fileURLToPath(
  new URL("./observe-release-health.sh", import.meta.url),
);
const source = readFileSync(probe, "utf8");
const contract = readFileSync(
  new URL(
    "../../packages/database/src/schema-compatibility.ts",
    import.meta.url,
  ),
  "utf8",
);
function revision(name: string) {
  return new RegExp(name + ' = "([0-9]+)"', "u").exec(contract)![1];
}
const functions = [...source.matchAll(/\["([a-z0-9-]+)", ([0-9]+)\]/gu)].map(
  (match) => ({
    id: match[1],
    slug: match[1],
    app: { id: "provena-workflows" },
    triggers: Array.from({ length: Number(match[2]) }, () => ({})),
  }),
);
assert.equal(functions.length, 125);

const curlStub = [
  "#!" + process.execPath,
  'const fs = require("node:fs");',
  "const args = process.argv.slice(2);",
  'const url = args.find((arg) => arg.startsWith("https://"));',
  'const fixtures = JSON.parse(fs.readFileSync(process.env.TEST_FIXTURES, "utf8"));',
  'let body; let status = "200";',
  'if (url.includes("api.vercel.com")) {',
  ' const app = url.includes("provena-web-") ? "web" : "workflows";',
  ' body = { readyState:"READY", target:"production", projectId:app, name:"provena-"+app+"-staging", meta:{provenaReleaseSha:process.env.GITHUB_SHA} };',
  '} else if (url.endsWith("/api/health")) body={status:"ok"};',
  'else if (url.endsWith("/api/ready")) body={...fixtures.ready,runtimeMinimumSchemaRevision:url.includes("provena-web-") ? fixtures.webMinimum : fixtures.workerMinimum};',
  'else if (url.includes("/functions?")) {',
  ' const query=new URL(url).searchParams; const limit=Number(query.get("limit"));',
  ' if(limit>100) {status="400"; body={errors:[{code:"invalid_field_format",message:"Limit cannot exceed 100"}]};}',
  " else {",
  '  const start=Number(query.get("cursor")??0); const end=start+limit;',
  "  body={data:fixtures.functions.slice(start,end),page:{limit,hasMore:end<fixtures.functions.length,...(end<fixtures.functions.length?{cursor:String(end)}:{})}};",
  " }",
  "}",
  'else if (url.endsWith("/apps/provena-workflows")) body=fixtures.app;',
  'else if (url.endsWith("/invoke")) {',
  ' const data=JSON.parse(args[args.indexOf("--data")+1]);',
  ' fs.appendFileSync(process.env.TEST_REQUESTS, data.idempotencyKey+"\\n");',
  ' body={data:{runId:"synthetic-canary"}};',
  '} else if (url.includes("/runs/")) {',
  ' body={data:{id:"synthetic-canary",app:{id:"provena-workflows"},function:{id:"infrastructure-canary"},status:process.env.TEST_STATUS,output:process.env.TEST_STATUS === "COMPLETED" ? {status:"ok"} : null}};',
  "} else process.exit(90);",
  'fs.writeFileSync(args[args.indexOf("--output")+1], JSON.stringify(body));',
  'if(args.includes("--write-out")) process.stdout.write(status);',
].join("\n");

function fixture(status: string, paused = false) {
  const directory = mkdtempSync(path.join(tmpdir(), "provena-observer-test-"));
  const fixtures = path.join(directory, "fixtures.json");
  const requests = path.join(directory, "requests.txt");
  writeFileSync(path.join(directory, "curl"), curlStub, { mode: 0o700 });
  const sleeps = path.join(directory, "sleeps.txt");
  writeFileSync(
    path.join(directory, "sleep"),
    '#!/bin/sh\nprintf "%s\\n" "$1" >> "$TEST_SLEEPS"\n',
    { mode: 0o700 },
  );
  writeFileSync(
    fixtures,
    JSON.stringify({
      webMinimum: revision("WEB_MIN_SCHEMA_REVISION"),
      workerMinimum: revision("WORKER_MIN_SCHEMA_REVISION"),
      functions: functions.map((f) => ({ ...f, isPaused: paused })),
      app: {
        data: {
          id: "provena-workflows",
          functionCount: functions.length,
          latestSync: {
            appVersion: "a".repeat(40),
            url: "https://provena-workflows-staging.vercel.app/api/inngest",
            status: "success",
          },
        },
      },
      ready: {
        status: "ready",
        schemaRevision: revision("MAX_SCHEMA_REVISION"),
        minimumRuntimeSchemaRevision: revision(
          "MINIMUM_RUNTIME_SCHEMA_REVISION",
        ),
        runtimeMinimumSchemaRevision: revision("WEB_MIN_SCHEMA_REVISION"),
        runtimeMaximumSchemaRevision: revision("MAX_SCHEMA_REVISION"),
        sendingReleaseEnabled: false,
        slackClientApprovalEnabled: false,
        instantlyProviderExecutionEnabled: false,
        contactEnrichmentEnabled: false,
        snd06InactiveCampaignEnabled: false,
      },
    }),
  );
  const env = {
    PATH:
      directory +
      path.delimiter +
      path.dirname(process.execPath) +
      path.delimiter +
      "/usr/bin:/bin",
    TEST_FIXTURES: fixtures,
    TEST_REQUESTS: requests,
    TEST_SLEEPS: sleeps,
    TEST_STATUS: status,
    RUNNER_TEMP: directory,
    GITHUB_SHA: "a".repeat(40),
    APP_VERSION: "a".repeat(40),
    GITHUB_RUN_ID: "123",
    GITHUB_RUN_ATTEMPT: "1",
    VERCEL_WEB_ORIGIN: "https://provena-web-staging.vercel.app",
    VERCEL_WORKFLOWS_ORIGIN: "https://provena-workflows-staging.vercel.app",
    VERCEL_WEB_PROJECT_ID: "web",
    VERCEL_WORKFLOWS_PROJECT_ID: "workflows",
    VERCEL_TOKEN: "synthetic",
    VERCEL_ORG_ID: "synthetic",
    HEALTHCHECK_TOKEN: "synthetic",
    INNGEST_API_KEY: "synthetic",
    INNGEST_ENVIRONMENT: "staging",
    SENDING_RELEASE_ENABLED: "",
    SLACK_CLIENT_APPROVAL_ENABLED: "",
    INSTANTLY_PROVIDER_EXECUTION_ENABLED: "",
    CONTACT_ENRICHMENT_ENABLED: "",
    SND06_INACTIVE_CAMPAIGN_ENABLED: "",
  };
  return {
    run: (sample = 1) =>
      spawnSync("bash", [probe, String(sample)], {
        env,
        encoding: "utf8",
        timeout: 30_000,
      }),
    requests: () => readFileSync(requests, "utf8").trim().split("\n"),
    canarySleepSeconds: () =>
      readFileSync(sleeps, "utf8")
        .trim()
        .split("\n")
        .filter((seconds) => seconds === "10")
        .reduce((total, seconds) => total + Number(seconds), 0),
    cleanup: () => rmSync(directory, { recursive: true, force: true }),
  };
}
test("each passing health sample invokes a fresh canary with a distinct idempotency key", () => {
  const f = fixture("COMPLETED");
  try {
    assert.equal(f.run(1).status, 0);
    assert.equal(f.run(2).status, 0);
    assert.deepEqual(f.requests(), [
      "batch-observation-123-1-1",
      "batch-observation-123-1-2",
    ]);
  } finally {
    f.cleanup();
  }
});
test("a failed canary reports its closed status and never passes the probe", () => {
  const f = fixture("FAILED");
  try {
    const result = f.run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /status=FAILED/u);
    assert.equal(f.requests().length, 1);
  } finally {
    f.cleanup();
  }
});
test("a canary that stays queued fails with a specific diagnostic without reinvocation", () => {
  const f = fixture("QUEUED");
  try {
    const result = f.run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /reason=completion_not_observed/u);
    assert.equal(f.requests().length, 1);
    assert.equal(f.canarySleepSeconds(), 290);
  } finally {
    f.cleanup();
  }
});
test("a paused staged function fails registry verification", () => {
  const f = fixture("COMPLETED", true);
  try {
    const result = f.run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /check=inngest_registry/u);
  } finally {
    f.cleanup();
  }
});
