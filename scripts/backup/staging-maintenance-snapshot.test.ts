import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  validateStagingSnapshotRequest,
  verifyStagingMaintenance,
  stagingDumpArguments,
  storageObjectDownloadPath,
  type StagingSnapshotRequest,
} from "./staging-maintenance-snapshot.js";
import { verifyAgeRelease } from "./staging-maintenance-age.js";
import { validateStagingCustodyLocation } from "./staging-maintenance-custody.js";
import {
  readStagingDatabaseInventory,
  stagingFileRecord,
  type StagingInventoryClient,
} from "./staging-maintenance-inventory.js";

const projectRef = "abcdefghijklmnopqrst";
const request: StagingSnapshotRequest = {
  projectRef,
  recipient: "age1" + "q".repeat(58),
  backupId: "2026-09-19-123-1",
  maintenanceEvidence: "private-maintenance/2026-09-19",
  workersDrained: true,
};
const environment = {
  APP_ENV: "staging",
  APP_VERSION: "a".repeat(40),
  GITHUB_REF: "refs/heads/main",
  DIRECT_URL: `postgresql://postgres:synthetic@db.${projectRef}.supabase.co:5432/postgres`,
  SUPABASE_PROJECT_REF: projectRef,
  SUPABASE_ORG_ID: "org-test",
  SUPABASE_REGION: "us-east-1",
  SUPABASE_ACCESS_TOKEN: "synthetic",
  INNGEST_API_KEY: "synthetic",
  INNGEST_ENVIRONMENT: "staging",
  VERCEL_TOKEN: "synthetic",
  VERCEL_ORG_ID: "team_test",
  VERCEL_WEB_PROJECT_ID: "web",
  VERCEL_WORKFLOWS_PROJECT_ID: "workflows",
  VERCEL_WEB_BOOTSTRAP_DEPLOYMENT_ID: "dpl_web",
  VERCEL_WORKFLOWS_BOOTSTRAP_DEPLOYMENT_ID: "dpl_workflows",
  HEALTHCHECK_TOKEN: "synthetic",
  SENDING_RELEASE_ENABLED: "0",
  INSTANTLY_PROVIDER_EXECUTION_ENABLED: "0",
  SND06_INACTIVE_CAMPAIGN_ENABLED: "0",
  TRIAGE_REPLY_SEND_ENABLED: "0",
  SLACK_CLIENT_APPROVAL_ENABLED: "0",
};

test("staging inventory assumes the non-inherited migrator role only for schema state", async () => {
  const statements: string[] = [];
  const client = {
    query: async (sql: string) => {
      statements.push(sql);
      if (sql === "select * from private.current_schema_state()")
        return {
          rows: [
            {
              current_revision: "20260924060000",
              minimum_runtime_revision: "20260923073824",
            },
          ],
        };
      if (sql.includes("from supabase_migrations.schema_migrations"))
        return { rows: [{ version: "20260924060000" }] };
      if (sql.includes("from pg_catalog.pg_class c")) return { rows: [] };
      if (sql.includes("select jsonb_build_object("))
        return { rows: [{ security: {} }] };
      return { rows: [] };
    },
  } as StagingInventoryClient;

  const inventory = await readStagingDatabaseInventory(client);

  assert.deepEqual(statements.slice(0, 3), [
    "set local role provena_migrator",
    "select * from private.current_schema_state()",
    "reset role",
  ]);
  assert.equal(inventory.currentRevision, "20260924060000");
  assert.deepEqual(inventory.tables, []);
});

test("capture requires exact staging identity, main, closed positive gates and completed drain", () => {
  assert.doesNotThrow(() =>
    validateStagingSnapshotRequest(request, environment),
  );
  for (const change of [
    { APP_ENV: "production" },
    { GITHUB_REF: "refs/heads/feature" },
    { SUPABASE_PROJECT_REF: "otherprojectabcdefgh" },
    { APP_VERSION: "wrong" },
    { DIRECT_URL: "postgresql://postgres:synthetic@localhost:5432/postgres" },
    {
      DIRECT_URL: `postgresql://postgres:synthetic@db.${projectRef}.supabase.co:6543/postgres`,
    },
    {
      DIRECT_URL:
        "postgresql://postgres.wrong:synthetic@aws.pooler.supabase.com:5432/postgres",
    },
    { VERCEL_WEB_BOOTSTRAP_DEPLOYMENT_ID: "" },
    { INNGEST_ENVIRONMENT: "production" },
    { SENDING_RELEASE_ENABLED: "1" },
    { INSTANTLY_PROVIDER_EXECUTION_ENABLED: "1" },
    { SND06_INACTIVE_CAMPAIGN_ENABLED: "1" },
    { TRIAGE_REPLY_SEND_ENABLED: "1" },
  ])
    assert.throws(() =>
      validateStagingSnapshotRequest(request, { ...environment, ...change }),
    );
  for (const change of [
    { workersDrained: false },
    { recipient: "AGE-SECRET-KEY-private" },
    { projectRef: "otherprojectabcdefgh" },
    { maintenanceEvidence: "" },
    { backupId: "../../outside" },
  ])
    assert.throws(() =>
      validateStagingSnapshotRequest({ ...request, ...change }, environment),
    );
});

test("Slack snapshot selection is explicit and the hosted gate must be off", () => {
  const slackRequest = { ...request, sourceProfile: "slack" as const };
  assert.doesNotThrow(() =>
    validateStagingSnapshotRequest(slackRequest, environment),
  );
  assert.throws(() =>
    validateStagingSnapshotRequest(slackRequest, {
      ...environment,
      SLACK_CLIENT_APPROVAL_ENABLED: "1",
    }),
  );
  assert.throws(() =>
    validateStagingSnapshotRequest(
      { ...request, sourceProfile: "other" as never },
      environment,
    ),
  );
});

test("full dump retains Auth schemas, owners and grants while roles omit passwords", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "staging-dump-test-"));
  try {
    const args = stagingDumpArguments(
      root,
      "/private/pg.env",
      "/private/root.crt",
      "00000001-00000002-1",
    );
    assert.ok(args.includes("--snapshot=00000001-00000002-1"));
    for (const forbidden of [
      "--data-only",
      "--schema=app",
      "--no-owner",
      "--no-privileges",
      "--exclude-schema=auth",
      "--no-large-objects",
    ])
      assert.ok(!args.includes(forbidden));
    assert.ok(!args.some((arg) => arg.includes("postgresql://")));
    assert.ok(args.includes("PGSSLMODE=verify-full"));
    const roles = stagingDumpArguments(
      root,
      "/private/pg.env",
      "/private/root.crt",
      "00000001-00000002-1",
      true,
    );
    assert.ok(roles.includes("--roles-only"));
    assert.ok(roles.includes("--no-role-passwords"));
    assert.throws(() =>
      stagingDumpArguments(
        root,
        "/private/pg.env",
        "/private/root.crt",
        "bad snapshot",
      ),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("storage paths preserve names without URL traversal or local filename interpolation", () => {
  assert.equal(
    storageObjectDownloadPath("intake-transcripts", "role 1/a?.txt"),
    "intake-transcripts/role%201/a%3F.txt",
  );
  for (const name of ["../secret", "a/../../secret", "a/./secret", "bad\0name"])
    assert.throws(() => storageObjectDownloadPath("intake-transcripts", name));
  assert.throws(() => storageObjectDownloadPath("../bucket", "file"));
});

test("custody refuses temporary worktrees and traversal; age rejects modified or unpinned binaries", () => {
  assert.equal(
    validateStagingCustodyLocation(
      "/Users/operator/code/provena",
      "2026-09-19-prepare",
    ),
    "/Users/operator/code/provena/.provena-staging-backups/2026-09-19-prepare",
  );
  for (const directory of [
    "/private/tmp/worktree",
    "/tmp/worktree",
    "relative",
    "/private/var/folders/random/T/worktree",
  ])
    assert.throws(() =>
      validateStagingCustodyLocation(directory, "2026-09-19-prepare"),
    );
  assert.throws(() =>
    validateStagingCustodyLocation("/Users/operator/code/provena", "../escape"),
  );
  assert.throws(() =>
    verifyAgeRelease(new Uint8Array([1, 2, 3]), "linux-amd64"),
  );
  assert.throws(() => verifyAgeRelease(new Uint8Array([1, 2, 3]), "unknown"));
});

test("archive file integrity detects same-size content replacement", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "staging-integrity-test-"));
  try {
    const file = path.join(root, "synthetic.bin");
    await writeFile(file, "synthetic-one");
    const before = await stagingFileRecord(
      file,
      "storage/objects/00000000.bin",
    );
    await writeFile(file, "synthetic-two");
    const after = await stagingFileRecord(file, "storage/objects/00000000.bin");
    assert.equal(before.bytes, after.bytes);
    assert.notEqual(before.sha256, after.sha256);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("manual snapshot uploads only ciphertext and demands exact successful main checks", () => {
  const workflow = readFileSync(
    new URL(
      "../../.github/workflows/backup-staging-maintenance.yml",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(workflow, /environment: staging/u);
  assert.match(workflow, /group: release-lane/u);
  assert.doesNotMatch(
    workflow,
    /schedule:|id-token: write|backup:production|db:reset|db:push/u,
  );
  const artifact = workflow.slice(
    workflow.indexOf("- name: Retain encrypted snapshot only"),
    workflow.indexOf("- name: Record capture boundary"),
  );
  assert.match(artifact, /snapshot[.]tar[.]age/u);
  assert.match(artifact, /retention[.]json/u);
  assert.doesNotMatch(artifact, /private|full[.]dump|identity|manifest|\*\*/u);
  const filter = workflow.match(
    /--arg sha "\$\{GITHUB_SHA\}" '([\s\S]*?)' > \/dev\/null/u,
  )?.[1];
  assert.ok(filter);
  const run = (name: string) => ({
    name,
    head_sha: environment.APP_VERSION,
    head_branch: "main",
    event: "push",
    created_at: "2026-09-19T00:00:00Z",
    status: "completed",
    conclusion: "success",
  });
  for (const [runs, expected] of [
    [[run("CI"), run("Database")], true],
    [[run("CI")], false],
    [[], false],
    [[run("CI"), { ...run("Database"), conclusion: "failure" }], false],
    [
      [
        run("CI"),
        run("Database"),
        {
          ...run("Database"),
          created_at: "2026-09-20T00:00:00Z",
          status: "in_progress",
          conclusion: null,
        },
      ],
      false,
    ],
  ] as const) {
    const result: ReturnType<typeof spawnSync> = spawnSync(
      "jq",
      ["-e", "--arg", "sha", environment.APP_VERSION, filter],
      { input: JSON.stringify({ workflow_runs: runs }), encoding: "utf8" },
    );
    assert.equal(result.status === 0, expected);
  }
});

test("live maintenance preflight refuses active apps, open Auth or a substituted canonical deployment", async () => {
  let fault = "";
  const called: string[] = [];
  const fetchApi: typeof fetch = async (input, init) => {
    const url = String(input);
    called.push(url);
    assert.ok(init?.method === undefined || init.method === "GET");
    let data: unknown;
    let status = 200;
    if (url.endsWith(`/projects/${projectRef}`))
      data = {
        id: fault === "project" ? "other" : projectRef,
        organization_id: environment.SUPABASE_ORG_ID,
        region: environment.SUPABASE_REGION,
        status: "ACTIVE_HEALTHY",
      };
    else if (url.endsWith("/config/auth"))
      data = {
        site_url: "https://provena-web-staging.vercel.app",
        uri_allow_list: "https://provena-web-staging.vercel.app/auth/callback",
        hook_before_user_created_enabled: true,
        hook_before_user_created_uri:
          "pg-functions://postgres/private/before_user_created",
        external_google_enabled: fault === "auth",
      };
    else if (url.includes("api.inngest.com"))
      data = {
        data: { id: "provena-workflows", isArchived: fault !== "active_app" },
      };
    else if (url.includes("api.vercel.com")) {
      const web = url.includes("provena-web-staging");
      data = {
        id:
          fault === "deployment"
            ? "unexpected"
            : web
              ? "dpl_web"
              : "dpl_workflows",
        projectId: web ? "web" : "workflows",
        readyState: "READY",
        target: "production",
      };
    } else if (url.endsWith("/api/ready")) {
      status = fault === "runtime" ? 200 : 503;
      data = { status: "unavailable", reason: "initializing" };
    } else assert.fail("unexpected hosted endpoint");
    return new Response(JSON.stringify(data), {
      status,
      headers: { "content-type": "application/json" },
    });
  };
  await verifyStagingMaintenance(environment, fetchApi);
  assert.equal(called.length, 7);
  for (const value of [
    "project",
    "auth",
    "active_app",
    "deployment",
    "runtime",
  ]) {
    fault = value;
    await assert.rejects(verifyStagingMaintenance(environment, fetchApi));
  }
});

test("production snapshots confine the reviewed profiles to the named project and closed gates", () => {
  for (const sourceProfile of [
    "sourcing",
    "review",
    "lineage",
    "judgement",
    "outreach",
    "weekly_sending",
    "blank_subjects",
    "company_brain",
    "chat_sourcing_exa",
    "linkedin",
    "runtime_20261129",
  ] as const) {
    const project = "rnhlaavrhzcjalzhsomi";
    const production = {
      ...environment,
      APP_ENV: "production",
      GITHUB_REF: "refs/heads/production-release",
      SUPABASE_PROJECT_REF: project,
      INNGEST_ENVIRONMENT: "production",
      DIRECT_URL: `postgresql://postgres:synthetic@db.${project}.supabase.co:5432/postgres`,
    };
    const capture = {
      ...request,
      projectRef: project,
      sourceProfile,
    };
    assert.doesNotThrow(() =>
      validateStagingSnapshotRequest(capture, production),
    );
    if (
      sourceProfile === "outreach" ||
      sourceProfile === "weekly_sending" ||
      sourceProfile === "blank_subjects" ||
      sourceProfile === "company_brain" ||
      sourceProfile === "chat_sourcing_exa"
    ) {
      const candidate = {
        ...production,
        APP_VERSION: "a".repeat(40),
        GITHUB_REF: `refs/heads/release-candidate/${"a".repeat(40)}`,
      };
      assert.doesNotThrow(() =>
        validateStagingSnapshotRequest(capture, candidate),
      );
      assert.throws(() =>
        validateStagingSnapshotRequest(capture, {
          ...candidate,
          APP_VERSION: "b".repeat(40),
        }),
      );
    }
    for (const patch of [
      { GITHUB_REF: "refs/heads/main" },
      { SUPABASE_PROJECT_REF: projectRef },
      { SLACK_CLIENT_APPROVAL_ENABLED: "1" },
      { TRIAGE_REPLY_SEND_ENABLED: "1" },
    ])
      assert.throws(() =>
        validateStagingSnapshotRequest(capture, { ...production, ...patch }),
      );
    for (const profile of ["sending", "slack"] as const)
      assert.throws(() =>
        validateStagingSnapshotRequest(
          { ...capture, sourceProfile: profile },
          production,
        ),
      );
  }
});
