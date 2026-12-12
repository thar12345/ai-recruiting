import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  instantlyMaintenanceProvisioningSha as provisioningSha,
  readInstantlyProvisioningVersions,
  provisionInstantlyPinnedDatabase,
  instantlyMaintenanceRuntimeSha as runtimeSha,
  instantlyMaintenanceSourceHead as sourceHead,
  instantlyMaintenanceTargetHead as targetHead,
  parseInstantlyMaintenanceRequest,
  runInstantlyStagingMaintenance,
  type InstantlyMaintenancePorts,
} from "./instantly-staging-maintenance.js";

const projectRef = "awlmdhtbmdygijyshhyp";
const deploymentIds = {
  expectedWebDeploymentId: "dpl_web",
  expectedWorkflowDeploymentId: "dpl_worker",
};
const sourceSha = "a".repeat(40);
const now = Date.parse("2026-11-16T12:00:00.000Z");
const environment = {
  APP_ENV: "staging",
  APP_VERSION: sourceSha,
  GITHUB_REF: "refs/heads/main",
  DIRECT_URL: `postgresql://postgres:synthetic@db.${projectRef}.supabase.co:5432/postgres?sslmode=verify-full`,
  SUPABASE_PROJECT_REF: projectRef,
  SUPABASE_ORG_ID: "org_synthetic",
  SUPABASE_REGION: "us-east-1",
  SUPABASE_ACCESS_TOKEN: "synthetic",
  INNGEST_API_KEY: "synthetic",
  INNGEST_ENVIRONMENT: "staging",
  VERCEL_TOKEN: "synthetic",
  VERCEL_ORG_ID: "team_synthetic",
  VERCEL_WEB_PROJECT_ID: "prj_web",
  VERCEL_WORKFLOWS_PROJECT_ID: "prj_worker",
  HEALTHCHECK_TOKEN: "synthetic",
  VERCEL_WEB_BOOTSTRAP_DEPLOYMENT_ID: undefined,
  VERCEL_WORKFLOWS_BOOTSTRAP_DEPLOYMENT_ID: undefined,
  SENDING_RELEASE_ENABLED: undefined,
  INSTANTLY_PROVIDER_EXECUTION_ENABLED: undefined,
  SND06_INACTIVE_CAMPAIGN_ENABLED: undefined,
  TRIAGE_REPLY_SEND_ENABLED: undefined,
  SLACK_CLIENT_APPROVAL_ENABLED: undefined,
};
function request(operation: "inspect" | "provision" | "archive" = "inspect") {
  return {
    operation,
    sourceSha,
    projectRef,
    ...deploymentIds,
    ...(operation === "inspect"
      ? {}
      : {
          evidenceObservedAt: new Date(now - 60_000).toISOString(),
          maintenanceEvidence: "PRO-594/approved-drain",
          workersDrained: true,
          providerPaused: true,
        }),
    ...(operation === "archive"
      ? { confirmSuppressPriorTestRecipient: true }
      : {}),
  };
}
function fixture(
  fault = "",
  initialHead = sourceHead,
  archiveField?: Readonly<{ isArchived?: unknown }>,
) {
  let head = initialHead;
  let sourceReads = 0;
  const writes: string[] = [];
  const requests: string[] = [];
  const rolloverRequests: unknown[] = [];
  const ports: InstantlyMaintenancePorts = {
    now: () => now,
    checkedVersions: async () =>
      fault === "extra_checked_migration"
        ? [sourceHead, targetHead, "20261116101300"]
        : [sourceHead, targetHead],
    readSource: async () => {
      sourceReads++;
      return {
        currentRevision:
          fault === "head" || (fault === "source_race" && sourceReads > 1)
            ? "20261117000000"
            : head,
        minimumRuntimeRevision:
          fault === "floor" ? sourceHead : "20261101021046",
        actorMatches: fault !== "actor",
        migrationVersions:
          fault === "ledger"
            ? ["20261115000000", sourceHead]
            : head === sourceHead
              ? [sourceHead]
              : [sourceHead, targetHead],
      };
    },
    provision: async (assertFreshEvidence) => {
      assertFreshEvidence();
      writes.push("provision");
      if (fault !== "provision_noop") head = targetHead;
    },
    rollover: async (_url, input) => {
      rolloverRequests.push(input);
      if (input.operation === "archive") {
        writes.push("archive");
        return { outcome: "archived", blockers: [] };
      }
      return {
        outcome: "blocked",
        blockers:
          fault === "operator_blocker"
            ? ["outbox", "membership", "schema"]
            : head === sourceHead
              ? ["schema", "membership"]
              : ["membership"],
      };
    },
    fetchApi: async (input, options) => {
      assert.equal(options?.method, undefined);
      assert.equal(options?.redirect, "error");
      const url = new URL(String(input));
      requests.push(url.href);
      let data: unknown;
      if (url.hostname === "api.supabase.com")
        data = {
          id: fault === "project" ? "rnhlaavrhzcjalzhsomi" : projectRef,
          organization_id: environment.SUPABASE_ORG_ID,
          region: "us-east-1",
          status: "ACTIVE_HEALTHY",
        };
      else if (url.hostname === "api.inngest.com")
        data = {
          data: {
            id: "provena-workflows",
            ...(archiveField ?? { isArchived: fault !== "active_app" }),
            functionCount: 65,
            latestSync: {
              appVersion: fault === "sync_sha" ? sourceSha : runtimeSha,
              url:
                fault === "sync_production"
                  ? "https://provena-workflows-production.vercel.app/api/inngest"
                  : "https://provena-workflows-staging.vercel.app/api/inngest",
              status: "success",
            },
          },
        };
      else if (url.hostname === "api.vercel.com") {
        const worker = /worker|workflows/u.test(url.pathname);
        const name = worker
          ? "provena-workflows-staging"
          : "provena-web-staging";
        const id = worker ? "prj_worker" : "prj_web";
        data = url.pathname.startsWith("/v9/projects/")
          ? {
              id,
              name: fault === "project_name" ? "provena-web-production" : name,
              accountId: environment.VERCEL_ORG_ID,
            }
          : {
              id:
                fault === "deployment_id"
                  ? "dpl_changed"
                  : worker
                    ? "dpl_worker"
                    : "dpl_web",
              projectId: id,
              name,
              readyState: "READY",
              target: "production",
              meta: {
                provenaReleaseSha:
                  fault === "deployment_sha" ? sourceSha : runtimeSha,
              },
            };
      } else if (
        url.hostname.endsWith("-staging.vercel.app") &&
        url.pathname === "/api/ready"
      ) {
        const worker = url.hostname.includes("workflows");
        data = {
          status: "ready",
          schemaRevision: head,
          minimumRuntimeSchemaRevision: "20261101021046",
          runtimeMinimumSchemaRevision: worker ? "20261116100100" : sourceHead,
          runtimeMaximumSchemaRevision: sourceHead,
          sendingReleaseEnabled: fault === "ready_sending",
          instantlyProviderExecutionEnabled: fault === "ready_provider",
          snd06InactiveCampaignEnabled: fault === "ready_inactive",
        };
      } else throw new Error("unexpected_request");
      if (fault === "malformed") data = null;
      return new Response(JSON.stringify(data), {
        status: fault === "http" ? 403 : 200,
      });
    },
  };
  return { ports, writes, requests, rolloverRequests };
}

test("defaults to read-only inspection, including an active app and pre-migration blockers", async () => {
  const input = { sourceSha, projectRef, ...deploymentIds };
  assert.equal(parseInstantlyMaintenanceRequest(input).operation, "inspect");
  const f = fixture("active_app");
  const result = await runInstantlyStagingMaintenance(
    input,
    environment,
    f.ports,
  );
  assert.equal(result.operation, "inspect");
  assert.deepEqual(f.writes, []);
  assert.equal(f.rolloverRequests.length, 1);
  assert.ok(f.requests.every((url) => !url.includes("instantly.ai")));
});

test("inspection accepts an omitted proto3 false isArchived field", async () => {
  const f = fixture("", sourceHead, {});
  const result = await runInstantlyStagingMaintenance(
    request(),
    environment,
    f.ports,
  );
  assert.equal(result.operation, "inspect");
  assert.equal(f.rolloverRequests.length, 1);
  assert.deepEqual(f.writes, []);
});

for (const operation of ["provision", "archive"] as const) {
  test(`${operation} rejects an omitted isArchived field before any write`, async () => {
    const f = fixture(
      "",
      operation === "archive" ? targetHead : sourceHead,
      {},
    );
    await assert.rejects(
      runInstantlyStagingMaintenance(request(operation), environment, f.ports),
    );
    assert.deepEqual(f.writes, []);
  });
}

for (const operation of ["inspect", "provision", "archive"] as const) {
  test(`${operation} rejects null and non-boolean isArchived values`, async () => {
    for (const isArchived of [null, "true", "false", 0, 1, [], {}]) {
      const f = fixture("", operation === "archive" ? targetHead : sourceHead, {
        isArchived,
      });
      await assert.rejects(
        runInstantlyStagingMaintenance(
          request(operation),
          environment,
          f.ports,
        ),
      );
      assert.deepEqual(f.writes, []);
      assert.deepEqual(f.rolloverRequests, []);
    }
  });
}

test("inspection remains available after historical archival", async () => {
  const f = fixture("", targetHead);
  f.ports.rollover = async (_url, input) => {
    assert.equal(input.operation, "inspect");
    return {
      outcome: "blocked",
      blockers: ["connection", "role", "archive_scope_free"],
    };
  };
  const result = await runInstantlyStagingMaintenance(
    request(),
    environment,
    f.ports,
  );
  assert.equal(result.operation, "inspect");
  assert.deepEqual(f.writes, []);
});

test("rechecks attestation freshness after slow platform reads and before provision", async () => {
  const f = fixture();
  let clockReads = 0;
  f.ports.now = () => (++clockReads < 3 ? now : now + 15 * 60_000);
  await assert.rejects(
    runInstantlyStagingMaintenance(request("provision"), environment, f.ports),
  );
  assert.deepEqual(f.writes, []);
});

test("provisions exactly the additive migration while retaining the deployed runtime", async () => {
  const f = fixture();
  const result = await runInstantlyStagingMaintenance(
    request("provision"),
    environment,
    f.ports,
  );
  assert.deepEqual(f.writes, ["provision"]);
  assert.equal(result.runtimeSha, runtimeSha);
  assert.equal(f.rolloverRequests.length, 1);
});

test("archives only with explicit company suppression through the existing strict operator", async () => {
  const f = fixture("", targetHead);
  const result = await runInstantlyStagingMaintenance(
    request("archive"),
    environment,
    f.ports,
  );
  assert.deepEqual(f.writes, ["archive"]);
  assert.equal(result.operation, "archive");
  assert.deepEqual(
    f.rolloverRequests.map((value) => {
      assert.ok(typeof value === "object" && value !== null);
      return Reflect.get(value, "confirmSuppressPriorTestRecipient");
    }),
    [true],
  );
});

for (const fault of [
  "head",
  "floor",
  "ledger",
  "actor",
  "extra_checked_migration",
  "source_race",
  "project",
  "active_app",
  "sync_sha",
  "sync_production",
  "project_name",
  "deployment_sha",
  "deployment_id",
  "ready_sending",
  "ready_provider",
  "ready_inactive",
  "malformed",
  "http",
  "operator_blocker",
]) {
  test(`refuses ${fault} before any write`, async () => {
    const f = fixture(fault);
    await assert.rejects(
      runInstantlyStagingMaintenance(
        request("provision"),
        environment,
        f.ports,
      ),
    );
    assert.deepEqual(f.writes, []);
  });
}

for (const [key, value] of Object.entries({
  APP_ENV: "production",
  APP_VERSION: "b".repeat(40),
  GITHUB_REF: "refs/heads/feature",
  SUPABASE_PROJECT_REF: "rnhlaavrhzcjalzhsomi",
  SUPABASE_REGION: "us-west-1",
  DIRECT_URL:
    "postgresql://postgres:synthetic@db.rnhlaavrhzcjalzhsomi.supabase.co:5432/postgres",
  INNGEST_ENVIRONMENT: "production",
  SENDING_RELEASE_ENABLED: "1",
  INSTANTLY_PROVIDER_EXECUTION_ENABLED: "1",
  SND06_INACTIVE_CAMPAIGN_ENABLED: "1",
  TRIAGE_REPLY_SEND_ENABLED: "1",
  VERCEL_WEB_PROJECT_ID: "prj_worker",
})) {
  test(`refuses unexpected ${key} before network or database writes`, async () => {
    const f = fixture();
    await assert.rejects(
      runInstantlyStagingMaintenance(
        request("provision"),
        { ...environment, [key]: value },
        f.ports,
      ),
    );
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.requests, []);
  });
}

test("requires fresh explicit write attestations and refuses unknown request fields", async () => {
  for (const change of [
    { workersDrained: false },
    { providerPaused: false },
    { evidenceObservedAt: "2026-11-16T11:44:59Z" },
    { evidenceObservedAt: "2026-11-16T12:00:01Z" },
    { evidenceObservedAt: "invalid" },
    { maintenanceEvidence: "secret\nvalue" },
    { confirmSuppressPriorTestRecipient: false },
    { extra: "field" },
  ]) {
    const f = fixture("", targetHead);
    await assert.rejects(
      runInstantlyStagingMaintenance(
        { ...request("archive"), ...change },
        environment,
        f.ports,
      ),
    );
    assert.deepEqual(f.writes, []);
  }
});

test("refuses provision replay and archive before its prerequisite migration", async () => {
  for (const [operation, head] of [
    ["provision", targetHead],
    ["archive", sourceHead],
  ] as const) {
    const f = fixture("", head);
    await assert.rejects(
      runInstantlyStagingMaintenance(request(operation), environment, f.ports),
    );
    assert.deepEqual(f.writes, []);
  }
});

test("does not report provision success without the new ledger readback", async () => {
  const f = fixture("provision_noop");
  await assert.rejects(
    runInstantlyStagingMaintenance(request("provision"), environment, f.ports),
  );
  assert.deepEqual(f.writes, ["provision"]);
});

test("refuses malformed or identical retained deployment identifiers", async () => {
  for (const ids of [
    { expectedWebDeploymentId: "https://other.example/" },
    { expectedWorkflowDeploymentId: "dpl_web" },
    { expectedWebDeploymentId: undefined },
  ]) {
    const f = fixture();
    await assert.rejects(
      runInstantlyStagingMaintenance(
        { ...request("provision"), ...ids },
        environment,
        f.ports,
      ),
    );
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.requests, []);
  }
});

function pinnedSourceFixture(fault = "") {
  const directory = fileURLToPath(
    new URL("../../.instantly-provisioning-source", import.meta.url),
  );
  const calls: string[] = [];
  const run = (
    program: string,
    args: string[],
    _timeout: number,
    cwd: string,
  ) => {
    assert.equal(cwd, directory);
    calls.push(program + " " + args.slice(0, 2).join(" "));
    if (program === "git") {
      if (args[1] === "--show-toplevel")
        return fault === "wrong_root" ? directory + "/other" : directory;
      if (args[1] === "HEAD")
        return fault === "wrong_sha" ? "b".repeat(40) : provisioningSha;
      assert.deepEqual(args, [
        "status",
        "--porcelain=v1",
        "--untracked-files=all",
      ]);
      return fault === "dirty"
        ? " M scripts/database/provision-hosted-database.ts\n"
        : fault === "untracked"
          ? "?? supabase/migrations/20261116101300_other.sql\n"
          : "";
    }
    if (program === "node") {
      assert.deepEqual(args.slice(0, 4), [
        "--import",
        "tsx",
        "--input-type=module",
        "--eval",
      ]);
      assert.match(
        args[4]!,
        /import \{readCheckedMigrationInventory\} from "[.]\/scripts\/database\/checked-migration-inventory[.]ts"/u,
      );
      assert.match(args[4]!, /MAX_SCHEMA_REVISION !== "20261116101200"/u);
      assert.match(
        args[4]!,
        /MINIMUM_RUNTIME_SCHEMA_REVISION !== "20261101021046"/u,
      );
      return JSON.stringify(
        fault === "later_migration"
          ? [sourceHead, targetHead, "20261116101300"]
          : fault === "malformed_inventory"
            ? [sourceHead, { version: targetHead }]
            : [sourceHead, targetHead],
      );
    }
    assert.equal(program, "pnpm");
    assert.deepEqual(args, ["db:hosted:provision", "--", "staging"]);
    return "Hosted staging database provisioning passed.";
  };
  return { calls, run };
}

test("reads inventory and runs the unchanged provisioner only in the immutable approved checkout", () => {
  const f = pinnedSourceFixture();
  assert.deepEqual(readInstantlyProvisioningVersions(f.run), [
    sourceHead,
    targetHead,
  ]);
  provisionInstantlyPinnedDatabase(() => {
    f.calls.push("freshness");
  }, f.run);
  assert.deepEqual(f.calls, [
    "git rev-parse --show-toplevel",
    "git rev-parse HEAD",
    "git status --porcelain=v1",
    "node --import tsx",
    "git rev-parse --show-toplevel",
    "git rev-parse HEAD",
    "git status --porcelain=v1",
    "node --import tsx",
    "freshness",
    "pnpm db:hosted:provision --",
  ]);
});

for (const fault of [
  "wrong_root",
  "wrong_sha",
  "dirty",
  "untracked",
  "later_migration",
  "malformed_inventory",
]) {
  test(`refuses ${fault} in the provisioning checkout before any hosted command`, () => {
    const f = pinnedSourceFixture(fault);
    assert.throws(() =>
      provisionInstantlyPinnedDatabase(() => undefined, f.run),
    );
    assert.ok(f.calls.every((call) => !call.startsWith("pnpm ")));
    if (["wrong_root", "wrong_sha", "dirty", "untracked"].includes(fault))
      assert.ok(f.calls.every((call) => !call.startsWith("node ")));
  });
}

test("revalidates snapshot cleanliness between inventory inspection and provision", () => {
  const clean = pinnedSourceFixture();
  const dirty = pinnedSourceFixture("dirty");
  assert.deepEqual(readInstantlyProvisioningVersions(clean.run), [
    sourceHead,
    targetHead,
  ]);
  assert.throws(() =>
    provisionInstantlyPinnedDatabase(() => undefined, dirty.run),
  );
  assert.ok(dirty.calls.every((call) => !call.startsWith("pnpm ")));
});

test("expired evidence after checkout validation prevents provisioning", () => {
  const f = pinnedSourceFixture();
  assert.throws(() =>
    provisionInstantlyPinnedDatabase(() => {
      throw new Error("stale_evidence");
    }, f.run),
  );
  assert.ok(f.calls.includes("node --import tsx"));
  assert.ok(f.calls.every((call) => !call.startsWith("pnpm ")));
});

test("workflow pins reviewed main, exact checks, paused manual lane and safe input boundaries", () => {
  const text = readFileSync(
    new URL(
      "../../.github/workflows/instantly-staging-maintenance.yml",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(text, /default: inspect/u);
  assert.match(
    text,
    new RegExp(
      "ref: " +
        provisioningSha +
        "\\n          path: [.]instantly-provisioning-source",
    ),
  );
  assert.match(text, /source_sha=ab539440bbbf488f39be5dd58c086d2148d1def4/u);
  assert.match(text, /test "\$\(git rev-parse HEAD\)" = "\$\{source_sha\}"/u);
  assert.equal(text.match(/all\(\["CI", "Database"\]\[\]/gu)?.length, 2);
  assert.match(
    text,
    /Install the approved database source dependencies\n        working-directory: [.]instantly-provisioning-source/u,
  );
  assert.match(
    text,
    /pnpm install --frozen-lockfile\n          test -z "\$\(git status --porcelain=v1 --untracked-files=all\)"/u,
  );
  assert.match(text, /environment: staging/u);
  assert.match(
    text,
    /group: release-lane\n  queue: max\n  cancel-in-progress: false/u,
  );
  assert.match(text, /test "\$\{GITHUB_REF\}" = "refs\/heads\/main"/u);
  assert.match(text, /test "\$\{REVIEWED_SOURCE_SHA\}" = "\$\{GITHUB_SHA\}"/u);
  assert.match(text, /all\(\["CI", "Database"\]\[\]/u);
  assert.match(
    text,
    /contains\(toJSON\(vars\), '"RELEASE_BATCHES_ENABLED"'\)/u,
  );
  assert.match(
    text,
    /test "\$\{RELEASE_BATCHES_VARIABLE_PRESENT\}" = "false"/u,
  );
  assert.match(text, /release-batches-cli[.]ts manual/u);
  assert.match(text, /EVIDENCE_JSON: \$\{\{ inputs[.]evidence_json \}\}/u);
  assert.match(
    text,
    /has\("operation"\) or has\("sourceSha"\) or has\("projectRef"\)/u,
  );
  const runBlocks = text
    .split(/\n\s+run: \|\n/u)
    .slice(1)
    .map((block) => block.split(/\n      - name:/u)[0])
    .join("\n");
  assert.doesNotMatch(runBlocks, /\$\{\{ inputs\./u);
  assert.doesNotMatch(
    text,
    /INSTANTLY_API_KEY|INNGEST_SIGNING_KEY|upload-artifact|actions: write|deploy:staging|prepare-staging-maintenance[.]ts/u,
  );
  const script = readFileSync(
    new URL("./instantly-staging-maintenance.ts", import.meta.url),
    "utf8",
  );
  assert.match(script, /\["db:hosted:provision", "--", "staging"\]/u);
  assert.doesNotMatch(
    script,
    /prepareStagingMaintenance|verifyStagingMaintenance|method: "(?:POST|PUT|DELETE|PATCH)"/u,
  );
});
