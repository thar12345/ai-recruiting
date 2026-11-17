import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { Client } from "pg";
import { loadStagingBackupEnvironment } from "../../packages/config/src/staging-backup.js";
import { verifiedPostgresConnection } from "@provena/database/transport-security";
import {
  executeInstantlyStagingRollover,
  parseInstantlyStagingRolloverRequest,
  stagingRolloverIds,
  type InstantlyStagingRolloverRequest,
} from "../operators/instantly-staging-rollover.js";
import {
  loadScopedSendingStagingTargetConfig,
  scopedSendingStagingProjectRef,
} from "../operators/scoped-sending-staging-target.js";

export const instantlyMaintenanceProvisioningSha =
  "ab539440bbbf488f39be5dd58c086d2148d1def4";
const provisioningDirectory = fileURLToPath(
  new URL("../../.instantly-provisioning-source", import.meta.url),
);
export const instantlyMaintenanceRuntimeSha =
  "26b175efc6e167ff310afa4078c2a30fae58e59e";
export const instantlyMaintenanceSourceHead = "20261116101100";
export const instantlyMaintenanceTargetHead = "20261116101200";
const floor = "20261101021046";
const actorMemberId = "2e5eb2a8-5e40-4f86-9478-df12c0fd4409";
const actorUserId = "bca4e5e6-cf54-4ffa-8111-a5de3a4d2553";
type Environment = ReturnType<typeof loadStagingBackupEnvironment>;
export interface InstantlyMaintenanceRequest {
  operation: "inspect" | "provision" | "archive";
  sourceSha: string;
  expectedWebDeploymentId: string;
  expectedWorkflowDeploymentId: string;
  projectRef: typeof scopedSendingStagingProjectRef;
  evidenceObservedAt?: string;
  maintenanceEvidence?: string;
  workersDrained?: true;
  providerPaused?: true;
  confirmSuppressPriorTestRecipient?: true;
}
interface SourceState {
  currentRevision: string;
  minimumRuntimeRevision: string;
  migrationVersions: readonly string[];
  actorMatches: boolean;
}
export interface InstantlyMaintenancePorts {
  fetchApi: typeof fetch;
  now: () => number;
  readSource: (url: string) => Promise<SourceState>;
  checkedVersions: () => Promise<readonly string[]>;
  provision: (assertFreshEvidence: () => void) => Promise<void>;
  rollover: (
    url: string,
    request: InstantlyStagingRolloverRequest,
  ) => ReturnType<typeof executeInstantlyStagingRollover>;
}
const failure = () => new Error("instantly_staging_maintenance_refused");
function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw failure();
  return value as Record<string, unknown>;
}
export function parseInstantlyMaintenanceRequest(
  value: unknown,
): InstantlyMaintenanceRequest {
  const row = record(value);
  const operation = row.operation ?? "inspect";
  const required = [
    "sourceSha",
    "projectRef",
    "expectedWebDeploymentId",
    "expectedWorkflowDeploymentId",
    ...(row.operation === undefined ? [] : ["operation"]),
  ];
  const writeKeys = [
    "evidenceObservedAt",
    "maintenanceEvidence",
    "workersDrained",
    "providerPaused",
    ...(operation === "archive" ? ["confirmSuppressPriorTestRecipient"] : []),
  ];
  const keys = operation === "inspect" ? required : [...required, ...writeKeys];
  if (
    (operation !== "inspect" &&
      operation !== "provision" &&
      operation !== "archive") ||
    typeof row.sourceSha !== "string" ||
    !/^[a-f0-9]{40}$/u.test(row.sourceSha) ||
    typeof row.expectedWebDeploymentId !== "string" ||
    !/^dpl_[a-zA-Z0-9]+$/u.test(row.expectedWebDeploymentId) ||
    typeof row.expectedWorkflowDeploymentId !== "string" ||
    !/^dpl_[a-zA-Z0-9]+$/u.test(row.expectedWorkflowDeploymentId) ||
    row.expectedWebDeploymentId === row.expectedWorkflowDeploymentId ||
    row.projectRef !== scopedSendingStagingProjectRef ||
    Object.keys(row).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(row, key))
  )
    throw failure();
  if (operation === "inspect")
    return {
      operation,
      sourceSha: row.sourceSha,
      projectRef: row.projectRef,
      expectedWebDeploymentId: row.expectedWebDeploymentId,
      expectedWorkflowDeploymentId: row.expectedWorkflowDeploymentId,
    };
  if (
    (operation !== "provision" && operation !== "archive") ||
    row.workersDrained !== true ||
    row.providerPaused !== true ||
    typeof row.maintenanceEvidence !== "string" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/u.test(row.maintenanceEvidence) ||
    typeof row.evidenceObservedAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(
      row.evidenceObservedAt,
    ) ||
    !Number.isFinite(Date.parse(row.evidenceObservedAt)) ||
    (operation === "archive" && row.confirmSuppressPriorTestRecipient !== true)
  )
    throw failure();
  return {
    operation,
    expectedWebDeploymentId: row.expectedWebDeploymentId,
    expectedWorkflowDeploymentId: row.expectedWorkflowDeploymentId,
    sourceSha: row.sourceSha,
    projectRef: row.projectRef,
    evidenceObservedAt: row.evidenceObservedAt,
    maintenanceEvidence: row.maintenanceEvidence,
    workersDrained: true,
    providerPaused: true,
    ...(operation === "archive"
      ? { confirmSuppressPriorTestRecipient: true as const }
      : {}),
  };
}
function requireFresh(request: InstantlyMaintenanceRequest, now: number) {
  if (request.operation === "inspect") return;
  const age = now - Date.parse(request.evidenceObservedAt ?? "");
  if (!Number.isFinite(age) || age < 0 || age > 15 * 60_000) throw failure();
}
async function readSource(url: string): Promise<SourceState> {
  const client = new Client({
    ...verifiedPostgresConnection(url),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
    application_name: "provena_instantly_staging_maintenance",
  });
  await client.connect();
  try {
    await client.query("begin isolation level repeatable read read only");
    await client.query("set local role provena_migrator");
    const state = await client.query<{
      current_revision: string;
      minimum_runtime_revision: string;
    }>("select * from private.current_schema_state()");
    const actor = await client.query<{ matches: boolean }>(
      "select exists(select 1 from app.members where id=$1::uuid and auth_user_id=$2::uuid and status='active') as matches",
      [actorMemberId, actorUserId],
    );
    await client.query("reset role");
    const versions = await client.query<{ version: string }>(
      "select version from supabase_migrations.schema_migrations order by version",
    );
    await client.query("rollback");
    if (state.rows.length !== 1 || actor.rows.length !== 1) throw failure();
    return {
      currentRevision: state.rows[0]!.current_revision,
      minimumRuntimeRevision: state.rows[0]!.minimum_runtime_revision,
      migrationVersions: versions.rows.map((row) => row.version),
      actorMatches: actor.rows[0]!.matches === true,
    };
  } finally {
    await client.end();
  }
}
type PinnedSourceCommand = (
  program: string,
  args: string[],
  timeout: number,
  cwd: string,
) => string;
const command: PinnedSourceCommand = (program, args, timeout, cwd) => {
  const result = spawnSync(program, args, {
    cwd,
    encoding: "utf8",
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
    timeout,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (
    result.status !== 0 ||
    result.error !== undefined ||
    result.signal !== null
  )
    throw failure();
  return result.stdout;
};
function verifyProvisioningCheckout(run: PinnedSourceCommand) {
  const git = (args: string[]) =>
    run("git", args, 10_000, provisioningDirectory).trim();
  if (
    git(["rev-parse", "--show-toplevel"]) !== provisioningDirectory ||
    git(["rev-parse", "HEAD"]) !== instantlyMaintenanceProvisioningSha ||
    git(["status", "--porcelain=v1", "--untracked-files=all"]) !== ""
  )
    throw failure();
}
// Execute the inventory reader inside its own immutable checkout: its root and
// compatibility constants are module-relative, not selected by process.cwd().
const pinnedInventoryProgram = `
import {readCheckedMigrationInventory} from "./scripts/database/checked-migration-inventory.ts";
import {MAX_SCHEMA_REVISION, MINIMUM_RUNTIME_SCHEMA_REVISION} from "./packages/database/src/schema-compatibility.ts";
if (MAX_SCHEMA_REVISION !== "20261116101200" || MINIMUM_RUNTIME_SCHEMA_REVISION !== "20261101021046") throw new Error("unexpected_schema_contract");
const versions = (await readCheckedMigrationInventory()).map(row => row.version);
console.log(JSON.stringify(versions));
`;
export function readInstantlyProvisioningVersions(
  run: PinnedSourceCommand = command,
): readonly string[] {
  verifyProvisioningCheckout(run);
  const value: unknown = JSON.parse(
    run(
      "node",
      [
        "--import",
        "tsx",
        "--input-type=module",
        "--eval",
        pinnedInventoryProgram,
      ],
      30_000,
      provisioningDirectory,
    ),
  );
  if (!Array.isArray(value)) throw failure();
  const versions: string[] = [];
  for (const version of value) {
    if (typeof version !== "string" || !/^\d{14}$/u.test(version))
      throw failure();
    versions.push(version);
  }
  if (
    versions.at(-1) !== instantlyMaintenanceTargetHead ||
    versions.at(-2) !== instantlyMaintenanceSourceHead ||
    new Set(versions).size !== versions.length ||
    !isDeepStrictEqual([...versions].sort(), versions)
  )
    throw failure();
  return versions;
}
export function provisionInstantlyPinnedDatabase(
  assertFreshEvidence: () => void,
  run: PinnedSourceCommand = command,
): void {
  readInstantlyProvisioningVersions(run);
  assertFreshEvidence();
  run(
    "pnpm",
    ["db:hosted:provision", "--", "staging"],
    20 * 60_000,
    provisioningDirectory,
  );
}
const livePorts: InstantlyMaintenancePorts = {
  fetchApi: fetch,
  now: Date.now,
  readSource,
  checkedVersions: async () => readInstantlyProvisioningVersions(),
  provision: async (assertFreshEvidence) => {
    provisionInstantlyPinnedDatabase(assertFreshEvidence);
  },
  rollover: (url, request) =>
    executeInstantlyStagingRollover(
      new Client({
        ...verifiedPostgresConnection(url),
        connectionTimeoutMillis: 10_000,
        application_name: "provena_staging_instantly_rollover",
      }),
      request,
    ),
};

/** Retains the deployed runtime. Archiving an app is not proof that its running steps drained. */
export async function runInstantlyStagingMaintenance(
  input: unknown,
  env: Environment = loadStagingBackupEnvironment(),
  ports: InstantlyMaintenancePorts = livePorts,
) {
  const request = parseInstantlyMaintenanceRequest(input);
  const config = loadScopedSendingStagingTargetConfig(env);
  if (
    env.APP_ENV !== "staging" ||
    env.INNGEST_ENVIRONMENT !== "staging" ||
    env.GITHUB_REF !== "refs/heads/main" ||
    env.APP_VERSION !== request.sourceSha ||
    env.VERCEL_WEB_PROJECT_ID === env.VERCEL_WORKFLOWS_PROJECT_ID ||
    [
      env.SENDING_RELEASE_ENABLED,
      env.INSTANTLY_PROVIDER_EXECUTION_ENABLED,
      env.SND06_INACTIVE_CAMPAIGN_ENABLED,
      env.TRIAGE_REPLY_SEND_ENABLED,
    ].some((value) => value !== undefined && value !== "")
  )
    throw failure();
  for (const value of [
    env.SUPABASE_ORG_ID,
    env.SUPABASE_ACCESS_TOKEN,
    env.INNGEST_API_KEY,
    env.VERCEL_TOKEN,
    env.VERCEL_ORG_ID,
    env.VERCEL_WEB_PROJECT_ID,
    env.VERCEL_WORKFLOWS_PROJECT_ID,
    env.HEALTHCHECK_TOKEN,
  ])
    if (typeof value !== "string" || value.length === 0) throw failure();
  const get = async (url: string, token: string) => {
    const response = await ports.fetchApi(url, {
      headers: { Authorization: `Bearer ${token}` },
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw failure();
    return record(await response.json());
  };
  const versions = await ports.checkedVersions();
  if (
    versions.at(-1) !== instantlyMaintenanceTargetHead ||
    versions.at(-2) !== instantlyMaintenanceSourceHead ||
    new Set(versions).size !== versions.length ||
    !isDeepStrictEqual([...versions].sort(), versions)
  )
    throw failure();
  const verifySource = async (expected?: string) => {
    const source = await ports.readSource(config.directUrl);
    if (
      !source.actorMatches ||
      source.minimumRuntimeRevision !== floor ||
      ![
        instantlyMaintenanceSourceHead,
        instantlyMaintenanceTargetHead,
      ].includes(source.currentRevision) ||
      (expected !== undefined && source.currentRevision !== expected) ||
      !isDeepStrictEqual(
        source.migrationVersions,
        versions.filter((version) => version <= source.currentRevision),
      )
    )
      throw failure();
    return source;
  };
  const verifyPlatform = async (head: string) => {
    requireFresh(request, ports.now());
    const project = await get(
      `https://api.supabase.com/v1/projects/${request.projectRef}`,
      env.SUPABASE_ACCESS_TOKEN!,
    );
    if (
      project.id !== request.projectRef ||
      project.organization_id !== env.SUPABASE_ORG_ID ||
      project.region !== "us-east-1" ||
      project.status !== "ACTIVE_HEALTHY"
    )
      throw failure();
    const app = record(
      (
        await get(
          "https://api.inngest.com/v2/apps/provena-workflows",
          env.INNGEST_API_KEY!,
        )
      ).data,
    );
    const sync = record(app.latestSync);
    if (
      app.id !== "provena-workflows" ||
      (Object.hasOwn(app, "isArchived") &&
        typeof app.isArchived !== "boolean") ||
      (request.operation !== "inspect" && app.isArchived !== true) ||
      app.functionCount !== 65 ||
      sync.appVersion !== instantlyMaintenanceRuntimeSha ||
      sync.url !== "https://provena-workflows-staging.vercel.app/api/inngest" ||
      !["success", "duplicate"].includes(String(sync.status))
    )
      throw failure();
    const team = encodeURIComponent(env.VERCEL_ORG_ID!);
    for (const runtime of [
      {
        name: "provena-web-staging",
        id: env.VERCEL_WEB_PROJECT_ID!,
        worker: false,
        expectedDeployment: request.expectedWebDeploymentId,
      },
      {
        name: "provena-workflows-staging",
        id: env.VERCEL_WORKFLOWS_PROJECT_ID!,
        worker: true,
        expectedDeployment: request.expectedWorkflowDeploymentId,
      },
    ]) {
      const project = await get(
        `https://api.vercel.com/v9/projects/${encodeURIComponent(runtime.id)}?teamId=${team}`,
        env.VERCEL_TOKEN!,
      );
      if (
        project.id !== runtime.id ||
        project.name !== runtime.name ||
        project.accountId !== env.VERCEL_ORG_ID
      )
        throw failure();
      const deployment = await get(
        `https://api.vercel.com/v13/deployments/${runtime.name}.vercel.app?teamId=${team}`,
        env.VERCEL_TOKEN!,
      );
      if (
        deployment.id !== runtime.expectedDeployment ||
        deployment.projectId !== runtime.id ||
        deployment.name !== runtime.name ||
        deployment.readyState !== "READY" ||
        deployment.target !== "production" ||
        record(deployment.meta).provenaReleaseSha !==
          instantlyMaintenanceRuntimeSha
      )
        throw failure();
      const ready = await get(
        `https://${runtime.name}.vercel.app/api/ready`,
        env.HEALTHCHECK_TOKEN!,
      );
      if (
        ready.status !== "ready" ||
        ready.schemaRevision !== head ||
        ready.minimumRuntimeSchemaRevision !== floor ||
        ready.runtimeMaximumSchemaRevision !== instantlyMaintenanceSourceHead ||
        ready.runtimeMinimumSchemaRevision !==
          (runtime.worker
            ? "20261116100100"
            : instantlyMaintenanceSourceHead) ||
        ready.sendingReleaseEnabled !== false ||
        (runtime.worker &&
          (ready.instantlyProviderExecutionEnabled !== false ||
            ready.snd06InactiveCampaignEnabled !== false))
      )
        throw failure();
    }
  };
  const source = await verifySource(
    request.operation === "provision"
      ? instantlyMaintenanceSourceHead
      : request.operation === "archive"
        ? instantlyMaintenanceTargetHead
        : undefined,
  );
  await verifyPlatform(source.currentRevision);
  const identity = {
    actorMemberId,
    actorAuthUserId: actorUserId,
    correlationId: randomUUID(),
    expectedWorkspaceId: stagingRolloverIds.workspace,
  };
  if (request.operation === "inspect") {
    const inspection = await ports.rollover(config.directUrl, {
      ...identity,
      operation: "inspect",
    });
    return {
      operation: "inspect",
      schemaRevision: source.currentRevision,
      runtimeSha: instantlyMaintenanceRuntimeSha,
      ...inspection,
      databaseMutated: false,
    };
  }
  if (request.operation === "provision") {
    const inspection = await ports.rollover(config.directUrl, {
      ...identity,
      operation: "inspect",
    });
    if (
      inspection.outcome !== "blocked" ||
      !isDeepStrictEqual([...inspection.blockers].sort(), [
        "membership",
        "schema",
      ])
    )
      throw failure();
  }
  // Revalidate the live boundary immediately before the only write-capable call.
  await verifySource(source.currentRevision);
  await verifyPlatform(source.currentRevision);
  requireFresh(request, ports.now());
  if (request.operation === "provision") {
    await ports.provision(() => requireFresh(request, ports.now()));
    await verifySource(instantlyMaintenanceTargetHead);
    await verifyPlatform(instantlyMaintenanceTargetHead);
    return {
      operation: "provision",
      outcome: "provisioned",
      schemaRevision: instantlyMaintenanceTargetHead,
      runtimeSha: instantlyMaintenanceRuntimeSha,
    };
  }
  const rollover = parseInstantlyStagingRolloverRequest({
    ...identity,
    operation: "archive",
    confirmQuiesced: true,
    confirmProviderPaused: true,
    confirmStagingGatesOff: true,
    confirmSuppressPriorTestRecipient: true,
    evidenceObservedAt: request.evidenceObservedAt,
    deploymentSha: instantlyMaintenanceRuntimeSha,
  });
  if (rollover === null) throw failure();
  const result = await ports.rollover(config.directUrl, rollover);
  if (result.outcome !== "archived") throw failure();
  await verifyPlatform(instantlyMaintenanceTargetHead);
  return {
    operation: "archive",
    ...result,
    runtimeSha: instantlyMaintenanceRuntimeSha,
  };
}
if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void (async () => {
    try {
      if (process.argv.length !== 3 || process.argv[2] === undefined)
        throw failure();
      const text = readFileSync(process.argv[2], "utf8");
      if (Buffer.byteLength(text) > 4096) throw failure();
      const input: unknown = JSON.parse(text);
      process.stdout.write(
        `${JSON.stringify(await runInstantlyStagingMaintenance(input))}\n`,
      );
    } catch {
      process.stderr.write(
        "Instantly staging maintenance refused or failed; keep releases paused and verify state before retrying.\n",
      );
      process.exitCode = 1;
    }
  })();
}
