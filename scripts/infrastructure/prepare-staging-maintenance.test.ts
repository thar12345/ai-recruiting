import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import test from "node:test";
import {
  maintenanceProjectDomainsMatch,
  prepareStagingMaintenance,
  protectedBootstrapCurlArguments,
  stagingMaintenanceProjectRef,
  type StagingMaintenancePorts,
  type StagingMaintenanceRequest,
} from "./prepare-staging-maintenance.js";

import {
  stagingMaintenanceSources,
  type StagingMaintenanceSourceProfile,
} from "../backup/staging-maintenance-source-profile.js";

const projectRef = stagingMaintenanceProjectRef;
const request: StagingMaintenanceRequest = {
  projectRef,
  expectedWebDeploymentId: "dpl_oldweb",
  expectedWorkflowDeploymentId: "dpl_oldworker",
  maintenanceEvidence: "private-maintenance/2026-09-19",
  workersDrained: true,
};
const env = {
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
  VERCEL_WEB_PROJECT_ID: "prj_web",
  VERCEL_WORKFLOWS_PROJECT_ID: "prj_worker",
  VERCEL_WEB_BOOTSTRAP_DEPLOYMENT_ID: "dpl_bootweb",
  VERCEL_WORKFLOWS_BOOTSTRAP_DEPLOYMENT_ID: "dpl_bootworker",
  HEALTHCHECK_TOKEN: "synthetic",
  SENDING_RELEASE_ENABLED: "0",
  INSTANTLY_PROVIDER_EXECUTION_ENABLED: "0",
  SND06_INACTIVE_CAMPAIGN_ENABLED: "0",
  TRIAGE_REPLY_SEND_ENABLED: "0",
  SLACK_CLIENT_APPROVAL_ENABLED: "0",
};
function fixture(
  initialFault = "",
  profile: StagingMaintenanceSourceProfile = "sending",
  surfaceEnv = env,
) {
  let fault = initialFault;
  const sourceHead = stagingMaintenanceSources[profile].head;
  const sourceFloor = stagingMaintenanceSources[profile].floor;
  const canonical = { web: "dpl_oldweb", worker: "dpl_oldworker" };
  const bootstrapSubstate: Record<"web" | "worker", string | undefined> = {
    web: fault === "staged_bootstrap" ? "STAGED" : "PROMOTED",
    worker: fault === "staged_bootstrap" ? "STAGED" : "PROMOTED",
  };
  if (fault === "staged_web_bootstrap") bootstrapSubstate.web = "STAGED";
  if (fault === "rolling_bootstrap") bootstrapSubstate.web = "ROLLING";
  if (fault === "unknown_substate") bootstrapSubstate.worker = undefined;
  const posts: string[] = [];
  const gets: string[] = [];
  const reads = { web: 0, worker: 0 };
  const ports: StagingMaintenancePorts = {
    wait: async () => undefined,
    probeBootstrap: async (origin, route, projectId, environment) => {
      assert.equal(environment.VERCEL_TOKEN, env.VERCEL_TOKEN);
      assert.equal(
        projectId,
        origin.includes("worker") ? "prj_worker" : "prj_web",
      );
      gets.push(`https://${origin}${route}`);
      if (fault === "protected_auth")
        throw new Error("synthetic_protected_probe_failed");
      if (route === "/api/health")
        return {
          status: 200,
          body: {
            status:
              fault === "web_health" && origin.startsWith("web-")
                ? "broken"
                : "ok",
          },
        };
      if (route === "/api/inngest")
        return { status: 503, body: { status: "unavailable" } };
      return {
        status: 503,
        body: { status: "unavailable", reason: "initializing" },
      };
    },
    checkedSourceVersions: async () => [sourceHead],
    readSource: async () => ({
      currentRevision: sourceHead,
      minimumRuntimeRevision:
        fault === "floor" ? "20260920010000" : sourceFloor,
      migrationVersions: fault === "ledger" ? ["unexpected"] : [sourceHead],
    }),
    fetchApi: async (input, init) => {
      const url = new URL(String(input));
      let data: unknown;
      let status = 200;
      if (init?.method === "POST") {
        assert.equal(url.origin, "https://api.vercel.com");
        assert.equal(url.searchParams.get("teamId"), env.VERCEL_ORG_ID);
        const runtime = url.pathname.includes("prj_worker") ? "worker" : "web";
        const target = runtime === "worker" ? "dpl_bootworker" : "dpl_bootweb";
        const project = runtime === "worker" ? "prj_worker" : "prj_web";
        assert.ok(
          url.pathname === `/v1/projects/${project}/rollback/${target}` ||
            url.pathname === `/v10/projects/${project}/promote/${target}`,
        );
        posts.push(url.pathname);
        if (fault === "rollback_refused")
          return new Response('{"error":{"code":"synthetic"}}', {
            status: 400,
          });
        // Vercel refuses to roll back to a build that never served traffic.
        if (
          url.pathname.includes("/rollback/") &&
          bootstrapSubstate[runtime] !== "PROMOTED"
        )
          return new Response('{"error":{"code":"synthetic"}}', {
            status: 422,
          });
        canonical[runtime] = target;
        bootstrapSubstate[runtime] = "PROMOTED";
        if (fault === "lost_ack") throw new Error("synthetic_lost_ack");
        return new Response("{}", { status: 202 });
      }
      assert.ok(init?.method === undefined || init.method === "GET");
      gets.push(url.href);
      if (url.hostname === "api.supabase.com") {
        const authOrigin =
          surfaceEnv.APP_ENV === "production"
            ? "https://useprovena.ai"
            : "https://provena-web-staging.vercel.app";
        data = url.pathname.endsWith("/config/auth")
          ? {
              site_url: authOrigin,
              uri_allow_list: `${authOrigin}/auth/callback`,
              hook_before_user_created_enabled: true,
              hook_before_user_created_uri:
                "pg-functions://postgres/private/before_user_created",
              external_google_enabled: fault === "auth",
            }
          : {
              id: surfaceEnv.SUPABASE_PROJECT_REF,
              organization_id: env.SUPABASE_ORG_ID,
              region: env.SUPABASE_REGION,
              status: "ACTIVE_HEALTHY",
            };
      } else if (url.hostname === "api.inngest.com")
        data = {
          data: { id: "provena-workflows", isArchived: fault !== "active_app" },
        };
      else if (url.hostname === "api.vercel.com") {
        assert.equal(url.searchParams.get("teamId"), env.VERCEL_ORG_ID);
        const runtime = /worker|workflows/.test(url.pathname)
          ? "worker"
          : "web";
        const name =
          runtime === "worker"
            ? `provena-workflows-${surfaceEnv.APP_ENV}`
            : `provena-web-${surfaceEnv.APP_ENV}`;
        const projectId = runtime === "worker" ? "prj_worker" : "prj_web";
        if (url.pathname.startsWith("/v13/deployments/")) {
          const isCanonical = url.pathname.endsWith(".vercel.app");
          if (isCanonical) reads[runtime]++;
          const id = isCanonical
            ? fault === "race" && runtime === "web" && reads.web === 2
              ? "dpl_unexpected"
              : canonical[runtime]
            : url.pathname.split("/").at(-1)!;
          const substate =
            id === "dpl_bootweb"
              ? bootstrapSubstate.web
              : id === "dpl_bootworker"
                ? bootstrapSubstate.worker
                : "PROMOTED";
          data = {
            id,
            name,
            projectId,
            readyState: "READY",
            ...(substate === undefined ? {} : { readySubstate: substate }),
            target: fault === "preview" ? "preview" : "production",
            url: `${runtime}-bootstrap.vercel.app`,
          };
        } else if (url.pathname.endsWith("/domains"))
          data = {
            domains: [
              { name: `${name}.vercel.app`, verified: true, redirect: null },
              ...(name === "provena-web-production"
                ? [
                    { name: "useprovena.ai", verified: true, redirect: null },
                    {
                      name: "www.useprovena.ai",
                      verified: true,
                      redirect: "useprovena.ai",
                      redirectStatusCode: 308,
                    },
                  ]
                : []),
              ...(fault === "domain"
                ? [{ name: "production.example.com" }]
                : []),
            ],
          };
        else data = { id: projectId, name, accountId: env.VERCEL_ORG_ID };
      } else if (url.hostname.endsWith(".vercel.app")) {
        assert.ok(
          !url.hostname.includes("bootstrap"),
          "immutable URLs require authenticated CLI probe",
        );
        const runtime = /worker|workflows/.test(url.hostname)
          ? "worker"
          : "web";
        const maintenance =
          url.hostname.includes("bootstrap") ||
          canonical[runtime].includes("boot");
        if (url.pathname === "/api/health") {
          data = {
            status:
              fault === "web_health" && runtime === "web" ? "broken" : "ok",
          };
        } else if (url.pathname === "/api/inngest") {
          status = 503;
          data = { status: "unavailable" };
        } else if (maintenance) {
          status = 503;
          data = { status: "unavailable", reason: "initializing" };
        } else {
          const production = surfaceEnv.APP_ENV === "production";
          const sendingReleaseEnabled =
            profile !== "sending" &&
            profile !== "submissions" &&
            profile !== "client_mailbox_staging" &&
            ((profile !== "linkedin" && profile !== "runtime_20261129") ||
              production);
          data = {
            status: "ready",
            schemaRevision: sourceHead,
            minimumRuntimeSchemaRevision: sourceFloor,
            runtimeMinimumSchemaRevision:
              profile === "sending"
                ? runtime === "worker"
                  ? "20260923140000"
                  : "20260924060000"
                : profile === "focus"
                  ? runtime === "worker" || production
                    ? "20261012204221"
                    : "20261012231252"
                  : profile === "outreach"
                    ? sourceHead
                    : profile === "weekly_sending" ||
                        profile === "blank_subjects" ||
                        profile === "company_brain" ||
                        profile === "chat_sourcing_exa" ||
                        profile === "client_mailbox_staging" ||
                        profile === "client_mailbox_production" ||
                        profile === "linkedin" ||
                        profile === "runtime_20261129"
                      ? stagingMaintenanceSources[profile][
                          runtime === "worker" ? "workerMinimum" : "webMinimum"
                        ]
                      : sourceFloor,
            runtimeMaximumSchemaRevision:
              profile === "focus" && production ? "20261012220000" : sourceHead,
            sendingReleaseEnabled:
              fault === "source_gate"
                ? !sendingReleaseEnabled
                : sendingReleaseEnabled,
          };
        }
      } else assert.fail("unexpected hosted destination");
      return new Response(JSON.stringify(data), {
        status,
        headers: { "content-type": "application/json" },
      });
    },
  };
  return {
    ports,
    posts,
    gets,
    canonical,
    setFault: (value: string) => {
      fault = value;
    },
  };
}

test("verifies both destinations before restoring workflows then web, and stops in maintenance", async () => {
  const f = fixture();
  const result = await prepareStagingMaintenance(request, env, f.ports);
  assert.deepEqual(f.posts, [
    "/v1/projects/prj_worker/rollback/dpl_bootworker",
    "/v1/projects/prj_web/rollback/dpl_bootweb",
  ]);
  assert.equal(result.databaseMutated, false);
  assert.equal(result.backupRequired, true);
  assert.equal(result.workflowDeploymentId, "dpl_bootworker");
  assert.equal(result.webDeploymentId, "dpl_bootweb");
  assert.equal(result.previousWebDeploymentId, "dpl_oldweb");
  assert.ok(
    f.gets.some((url) => url.endsWith("web-bootstrap.vercel.app/api/health")),
  );
});

test("prepares each client-mailbox and LinkedIn source with its recorded sending gate", async () => {
  for (const [production, profile] of [
    [false, "client_mailbox_staging"],
    [true, "client_mailbox_production"],
    [false, "linkedin"],
    [true, "linkedin"],
    [false, "runtime_20261129"],
    [true, "runtime_20261129"],
  ] as const) {
    const project = production ? "rnhlaavrhzcjalzhsomi" : projectRef;
    const surface = {
      ...env,
      APP_ENV: production ? "production" : "staging",
      INNGEST_ENVIRONMENT: production ? "production" : "staging",
      GITHUB_REF: production
        ? `refs/heads/release-candidate/${env.APP_VERSION}`
        : "refs/heads/main",
      SUPABASE_PROJECT_REF: project,
      DIRECT_URL: `postgresql://postgres:synthetic@db.${project}.supabase.co:5432/postgres`,
    };
    const f = fixture("", profile, surface);
    await prepareStagingMaintenance(
      { ...request, projectRef: project, sourceProfile: profile },
      surface,
      f.ports,
    );
    assert.equal(f.posts.length, 2);

    const changedGate = fixture("source_gate", profile, surface);
    await assert.rejects(
      prepareStagingMaintenance(
        { ...request, projectRef: project, sourceProfile: profile },
        surface,
        changedGate.ports,
      ),
      /source_readiness_sending_release/u,
    );
    assert.deepEqual(changedGate.posts, []);
  }
});

test("prepares the exact LinkedIn staging source and rejects an enabled sending gate", async () => {
  const profile = "linkedin";
  const accepted = fixture("", profile);
  await prepareStagingMaintenance(
    { ...request, sourceProfile: profile },
    env,
    accepted.ports,
  );
  assert.equal(accepted.posts.length, 2);

  const refused = fixture("source_gate", profile);
  await assert.rejects(
    prepareStagingMaintenance(
      { ...request, sourceProfile: profile },
      env,
      refused.ports,
    ),
    /source_readiness_sending_release/u,
  );
  assert.deepEqual(refused.posts, []);
});
test("prepares only the exact Slack current-main source with the hosted Slack gate off", async () => {
  const f = fixture("", "slack");
  const slackRequest = { ...request, sourceProfile: "slack" as const };
  const result = await prepareStagingMaintenance(slackRequest, env, f.ports);
  assert.equal(result.sourceHead, "20261004050000");
  assert.equal(result.sourceFloor, "20261004050000");
  assert.equal(result.sourceProfile, "slack");
  assert.equal(f.posts.length, 2);
  const gated = fixture("", "slack");
  await assert.rejects(
    prepareStagingMaintenance(
      slackRequest,
      { ...env, SLACK_CLIENT_APPROVAL_ENABLED: "1" },
      gated.ports,
    ),
  );
  assert.deepEqual(gated.posts, []);
  const wrongSource = fixture();
  await assert.rejects(
    prepareStagingMaintenance(slackRequest, env, wrongSource.ports),
  );
  assert.deepEqual(wrongSource.posts, []);
  const wrongGate = fixture("source_gate", "slack");
  await assert.rejects(
    prepareStagingMaintenance(slackRequest, env, wrongGate.ports),
  );
  assert.deepEqual(wrongGate.posts, []);
});
for (const fault of [
  "floor",
  "ledger",
  "auth",
  "active_app",
  "preview",
  "domain",
  "web_health",
  "protected_auth",
  "rolling_bootstrap",
  "unknown_substate",
]) {
  test(`refuses ${fault} before either routing mutation`, async () => {
    const f = fixture(fault);
    await assert.rejects(prepareStagingMaintenance(request, env, f.ports));
    assert.deepEqual(f.posts, []);
  });
}
test("requires staging/main identity, closed gates and exact drain/target confirmation", async () => {
  for (const changed of [
    { APP_ENV: "production" },
    { GITHUB_REF: "refs/heads/feature" },
    { SUPABASE_PROJECT_REF: "wrong" },
    { TRIAGE_REPLY_SEND_ENABLED: "1" },
    { SENDING_RELEASE_ENABLED: "1" },
    { INSTANTLY_PROVIDER_EXECUTION_ENABLED: "1" },
    { SND06_INACTIVE_CAMPAIGN_ENABLED: "1" },
    { DIRECT_URL: "postgresql://postgres:synthetic@localhost:5432/postgres" },
  ]) {
    const f = fixture();
    await assert.rejects(
      prepareStagingMaintenance(request, { ...env, ...changed }, f.ports),
    );
    assert.deepEqual(f.posts, []);
  }
  for (const changed of [
    { workersDrained: false },
    { maintenanceEvidence: "" },
    { expectedWebDeploymentId: "dpl_wrong" },
    { expectedWorkflowDeploymentId: "dpl_wrong" },
  ]) {
    const f = fixture();
    await assert.rejects(
      prepareStagingMaintenance({ ...request, ...changed }, env, f.ports),
    );
    assert.deepEqual(f.posts, []);
  }
});
test("matching request and environment cannot substitute another project in the same organisation", async () => {
  const f = fixture();
  const other = "abcdefghijklmnopqrst";
  await assert.rejects(
    prepareStagingMaintenance(
      { ...request, projectRef: other },
      {
        ...env,
        SUPABASE_PROJECT_REF: other,
        DIRECT_URL: `postgresql://postgres:synthetic@db.${other}.supabase.co:5432/postgres`,
      },
      f.ports,
    ),
  );
  assert.deepEqual(f.posts, []);
  assert.deepEqual(f.gets, []);
});

test("immutable bootstrap probes use pinned Vercel curl and keep credentials out of argv", () => {
  const args = protectedBootstrapCurlArguments(
    "worker-bootstrap.vercel.app",
    "/api/ready",
    "/private/response.json",
  );
  assert.deepEqual(args.slice(0, 4), [
    "dlx",
    "vercel@59.3.0",
    "curl",
    "/api/ready",
  ]);
  const separator = args.indexOf("--");
  assert.ok(separator > args.indexOf("curl"));
  assert.ok(!args.includes("--token"));
  assert.ok(!args.includes("--scope"));
  assert.ok(!args.includes(env.VERCEL_TOKEN!));
  assert.ok(!args.includes(env.VERCEL_ORG_ID!));
  assert.equal(
    args[args.indexOf("--deployment") + 1],
    "https://worker-bootstrap.vercel.app",
  );
  assert.ok(
    !args.includes("--fail-with-body"),
    "expected bootstrap 503 must remain readable",
  );
  assert.ok(!args.includes("login") && !args.includes("link"));
  assert.throws(() =>
    protectedBootstrapCurlArguments(
      "attacker.example.com",
      "/api/ready",
      "/private/out",
    ),
  );
  assert.throws(() =>
    protectedBootstrapCurlArguments(
      "worker-bootstrap.vercel.app",
      "/api/mutate",
      "/private/out",
    ),
  );
});

test("will not overwrite a raced web deployment after workflows entered maintenance", async () => {
  const f = fixture("race");
  await assert.rejects(prepareStagingMaintenance(request, env, f.ports));
  assert.deepEqual(f.posts, [
    "/v1/projects/prj_worker/rollback/dpl_bootworker",
  ]);
  assert.equal(f.canonical.worker, "dpl_bootworker");
});
test("a refused routing request names the runtime and HTTP status without moving traffic", async () => {
  const f = fixture("rollback_refused");
  await assert.rejects(
    prepareStagingMaintenance(request, env, f.ports),
    /^Error: staging_maintenance_preparation_failed:workflow_routing_http_400$/u,
  );
  assert.deepEqual(f.posts, [
    "/v1/projects/prj_worker/rollback/dpl_bootworker",
  ]);
  assert.notEqual(f.canonical.worker, "dpl_bootworker");
});
test("a never-promoted (STAGED) bootstrap is promoted, never rolled back", async () => {
  const f = fixture("staged_bootstrap");
  const result = await prepareStagingMaintenance(request, env, f.ports);
  assert.deepEqual(f.posts, [
    "/v10/projects/prj_worker/promote/dpl_bootworker",
    "/v10/projects/prj_web/promote/dpl_bootweb",
  ]);
  assert.equal(result.workflowDeploymentId, "dpl_bootworker");
  assert.equal(result.webDeploymentId, "dpl_bootweb");
  assert.deepEqual(f.canonical, {
    web: "dpl_bootweb",
    worker: "dpl_bootworker",
  });
});
test("each runtime picks its routing write from its own bootstrap substate", async () => {
  const f = fixture("staged_web_bootstrap");
  await prepareStagingMaintenance(request, env, f.ports);
  assert.deepEqual(f.posts, [
    "/v1/projects/prj_worker/rollback/dpl_bootworker",
    "/v10/projects/prj_web/promote/dpl_bootweb",
  ]);
});
test("an unrecognised bootstrap substate names the stage without moving traffic", async () => {
  for (const [fault, runtime] of [
    ["rolling_bootstrap", "web"],
    ["unknown_substate", "workflow"],
  ] as const) {
    const f = fixture(fault);
    await assert.rejects(
      prepareStagingMaintenance(request, env, f.ports),
      new RegExp(`:${runtime}_bootstrap_substate$`, "u"),
    );
    assert.deepEqual(f.posts, []);
  }
});
test("a bootstrap that changes substate after preflight is refused before its routing write", async () => {
  const f = fixture();
  const fetchApi = f.ports.fetchApi;
  let preflightDone = false;
  const ports: StagingMaintenancePorts = {
    ...f.ports,
    fetchApi: async (input, init) => {
      const response = await fetchApi(input, init);
      const url = new URL(String(input));
      if (url.pathname === "/v13/deployments/dpl_bootworker") {
        if (!preflightDone) {
          preflightDone = true;
          return response;
        }
        const body = (await response.json()) as Record<string, unknown>;
        return Response.json({ ...body, readySubstate: "ROLLING" });
      }
      return response;
    },
  };
  await assert.rejects(
    prepareStagingMaintenance(request, env, ports),
    /:workflow_routing_bootstrap_substate$/u,
  );
  assert.deepEqual(f.posts, []);
});
test("a raced canonical deployment names the routing confirmation stage", async () => {
  const f = fixture("race");
  await assert.rejects(
    prepareStagingMaintenance(request, env, f.ports),
    /:web_routing_identity$/u,
  );
});
test("ambiguous routing acknowledgement is not retried; a fresh identity-checked run resumes partial maintenance", async () => {
  const f = fixture("lost_ack");
  await assert.rejects(prepareStagingMaintenance(request, env, f.ports));
  assert.deepEqual(f.posts, [
    "/v1/projects/prj_worker/rollback/dpl_bootworker",
  ]);
  f.setFault("");
  await prepareStagingMaintenance(request, env, f.ports);
  assert.deepEqual(f.posts, [
    "/v1/projects/prj_worker/rollback/dpl_bootworker",
    "/v1/projects/prj_web/rollback/dpl_bootweb",
  ]);
  await prepareStagingMaintenance(request, env, f.ports);
  assert.equal(f.posts.length, 2);
});
test("manual workflow shares the release lock, demands exact main CI and Database, and contains no migration/deploy/sync", () => {
  const workflow = readFileSync(
    new URL(
      "../../.github/workflows/prepare-staging-maintenance.yml",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(workflow, /environment: staging/u);
  assert.match(workflow, /group: release-lane/u);
  assert.match(workflow, /cancel-in-progress: false/u);
  assert.doesNotMatch(
    workflow,
    /schedule:|db:hosted:provision|vercel.*deploy|\/syncs|backup:production|bootstrap_foundation/u,
  );
  const filter = workflow.match(
    /--arg sha "\$\{GITHUB_SHA\}" '([\s\S]*?)' > \/dev\/null/u,
  )?.[1];
  assert.ok(filter);
  const run = (name: string) => ({
    name,
    head_sha: env.APP_VERSION,
    head_branch: "main",
    event: "push",
    created_at: "2026-09-19T00:00:00Z",
    status: "completed",
    conclusion: "success",
  });
  for (const [runs, allowed] of [
    [[run("CI"), run("Database")], true],
    [[run("CI")], false],
    [[], false],
    [[run("CI"), { ...run("Database"), head_sha: "b".repeat(40) }], false],
    [[run("CI"), { ...run("Database"), conclusion: "failure" }], false],
  ] as const) {
    const result: ReturnType<typeof spawnSync> = spawnSync(
      "jq",
      ["-e", "--arg", "sha", env.APP_VERSION, filter],
      { input: JSON.stringify({ workflow_runs: runs }), encoding: "utf8" },
    );
    assert.equal(result.status === 0, allowed);
  }
});

test("reads protected schema state as the migrator before returning to the direct role", () => {
  const source = readFileSync(
    new URL("./prepare-staging-maintenance.ts", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /set local role provena_migrator[\s\S]*private[.]current_schema_state\(\)[\s\S]*reset role[\s\S]*supabase_migrations[.]schema_migrations/u,
  );
});

test("prepares every reviewed source on both hosted environments", async () => {
  for (const profile of [
    "sourcing",
    "review",
    "lineage",
    "judgement",
    "focus",
    "submissions",
    "outreach",
    "weekly_sending",
    "blank_subjects",
    "company_brain",
    "chat_sourcing_exa",
  ] as const) {
    for (const production of [false, true]) {
      const project = production ? "rnhlaavrhzcjalzhsomi" : projectRef;
      const surface = {
        ...env,
        APP_ENV: production ? "production" : "staging",
        INNGEST_ENVIRONMENT: production ? "production" : "staging",
        GITHUB_REF: production
          ? "refs/heads/production-release"
          : "refs/heads/main",
        SUPABASE_PROJECT_REF: project,
        DIRECT_URL: `postgresql://postgres:synthetic@db.${project}.supabase.co:5432/postgres`,
      };
      const f = fixture("", profile, surface);
      await prepareStagingMaintenance(
        { ...request, projectRef: project, sourceProfile: profile },
        surface,
        f.ports,
      );
      assert.equal(f.posts.length, 2);
      assert.deepEqual(f.canonical, {
        web: "dpl_bootweb",
        worker: "dpl_bootworker",
      });
    }
  }
});

test("an exact Outreach candidate prepares production through the same platform checks", async () => {
  const project = "rnhlaavrhzcjalzhsomi";
  const surface = {
    ...env,
    APP_ENV: "production",
    APP_VERSION: "a".repeat(40),
    INNGEST_ENVIRONMENT: "production",
    GITHUB_REF: `refs/heads/release-candidate/${"a".repeat(40)}`,
    SUPABASE_PROJECT_REF: project,
    DIRECT_URL: `postgresql://postgres:synthetic@db.${project}.supabase.co:5432/postgres`,
  };
  const f = fixture("", "outreach", surface);
  await prepareStagingMaintenance(
    { ...request, projectRef: project, sourceProfile: "outreach" },
    surface,
    f.ports,
  );
  assert.deepEqual(f.canonical, {
    web: "dpl_bootweb",
    worker: "dpl_bootworker",
  });
  const mismatched = fixture("", "outreach", surface);
  await assert.rejects(
    prepareStagingMaintenance(
      { ...request, projectRef: project, sourceProfile: "outreach" },
      { ...surface, APP_VERSION: "b".repeat(40) },
      mismatched.ports,
    ),
  );
  assert.deepEqual(mismatched.posts, []);
});

test("refuses a submissions source whose sending release is open on both hosted environments", async () => {
  for (const production of [false, true]) {
    const project = production ? "rnhlaavrhzcjalzhsomi" : projectRef;
    const surface = {
      ...env,
      APP_ENV: production ? "production" : "staging",
      INNGEST_ENVIRONMENT: production ? "production" : "staging",
      GITHUB_REF: production
        ? "refs/heads/production-release"
        : "refs/heads/main",
      SUPABASE_PROJECT_REF: project,
      DIRECT_URL: `postgresql://postgres:synthetic@db.${project}.supabase.co:5432/postgres`,
    };
    const f = fixture("source_gate", "submissions", surface);
    await assert.rejects(
      prepareStagingMaintenance(
        { ...request, projectRef: project, sourceProfile: "submissions" },
        surface,
        f.ports,
      ),
      /_source_readiness_sending_release$/u,
    );
    assert.deepEqual(f.posts, []);
  }
});

test("production cannot admit legacy maintenance profiles or a substituted project", async () => {
  for (const profile of ["sending", "slack"] as const) {
    const surface = {
      ...env,
      APP_ENV: "production",
      INNGEST_ENVIRONMENT: "production",
      GITHUB_REF: "refs/heads/production-release",
      SUPABASE_PROJECT_REF: "rnhlaavrhzcjalzhsomi",
    };
    const f = fixture("", profile, surface);
    await assert.rejects(
      prepareStagingMaintenance(
        {
          ...request,
          projectRef: surface.SUPABASE_PROJECT_REF,
          sourceProfile: profile,
        },
        surface,
        f.ports,
      ),
    );
    assert.equal(f.posts.length, 0);
    assert.equal(f.gets.length, 0);
  }
});

test("maintenance admits only the canonical route, plus the public origin on production web", () => {
  const route = (name: string, extra: Record<string, unknown> = {}) => ({
    name,
    verified: true,
    redirect: null,
    ...extra,
  });
  const www = route("www.useprovena.ai", {
    redirect: "useprovena.ai",
    redirectStatusCode: 308,
  });
  const web = "provena-web-production";
  const publicDomains = [
    route(`${web}.vercel.app`),
    route("useprovena.ai"),
    www,
  ];
  for (const project of [
    "provena-web-staging",
    "provena-workflows-staging",
    "provena-workflows-production",
    web,
  ])
    assert.equal(
      maintenanceProjectDomainsMatch(project, {
        domains: [route(`${project}.vercel.app`)].concat(
          project === web ? [route("useprovena.ai")] : [],
        ),
      }),
      true,
    );
  assert.equal(
    maintenanceProjectDomainsMatch(web, { domains: publicDomains }),
    true,
  );
  assert.equal(
    maintenanceProjectDomainsMatch(web, {
      domains: publicDomains,
      pagination: { next: null },
    }),
    true,
  );
  for (const domains of [
    [route(`${web}.vercel.app`)],
    [route("useprovena.ai"), www],
    [...publicDomains, route("production.example.com")],
    [...publicDomains, route("useprovena.ai")],
    [route(`${web}.vercel.app`), route("useprovena.ai", { verified: false })],
    [route(`${web}.vercel.app`), route("useprovena.ai", { redirect: "x" })],
    [route(`${web}.vercel.app`), route("useprovena.ai", { gitBranch: "main" })],
    [
      route(`${web}.vercel.app`),
      route("useprovena.ai"),
      route("www.useprovena.ai"),
    ],
    [
      route(`${web}.vercel.app`),
      route("useprovena.ai"),
      { ...www, redirectStatusCode: 307 },
    ],
  ])
    assert.equal(maintenanceProjectDomainsMatch(web, { domains }), false);
  assert.equal(
    maintenanceProjectDomainsMatch(web, {
      domains: publicDomains,
      pagination: { next: 1 },
    }),
    false,
  );
  for (const project of ["provena-web-staging", "provena-workflows-production"])
    assert.equal(
      maintenanceProjectDomainsMatch(project, {
        domains: [route(`${project}.vercel.app`), route("useprovena.ai")],
      }),
      false,
    );
});
