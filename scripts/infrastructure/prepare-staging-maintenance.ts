import { isDeepStrictEqual } from "node:util";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import { verifiedPostgresConnection } from "@provena/database/transport-security";
import { loadStagingBackupEnvironment } from "../../packages/config/src/staging-backup.js";
import {
  maintenanceAuthUrlsMatch,
  verifyStagingMaintenance,
} from "../backup/staging-maintenance-snapshot.js";
import {
  maintenanceEnvironmentMatches,
  maintenanceRuntimeWindowMatches,
  stagingMaintenanceSourceProfile,
  stagingMaintenanceSources,
  type StagingMaintenanceSourceProfile,
} from "../backup/staging-maintenance-source-profile.js";

type Environment = ReturnType<typeof loadStagingBackupEnvironment>;
export interface StagingMaintenanceRequest {
  sourceProfile?: StagingMaintenanceSourceProfile;
  projectRef: string;
  expectedWebDeploymentId: string;
  expectedWorkflowDeploymentId: string;
  maintenanceEvidence: string;
  workersDrained: boolean;
}
interface SourceState {
  currentRevision: string;
  minimumRuntimeRevision: string;
  migrationVersions: readonly string[];
}
export interface StagingMaintenancePorts {
  fetchApi: typeof fetch;
  probeBootstrap: (
    origin: string,
    route: string,
    projectId: string,
    environment: Environment,
  ) => Promise<{ status: number; body: unknown }>;
  readSource: (url: string) => Promise<SourceState>;
  checkedSourceVersions: (head: string) => Promise<readonly string[]>;
  wait: (milliseconds: number) => Promise<unknown>;
}
export const stagingMaintenanceProjectRef = "awlmdhtbmdygijyshhyp";
const failure = () => new Error("staging_maintenance_preparation_failed");
const asRecord = (value: unknown): Record<string, unknown> => {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw failure();
  return value as Record<string, unknown>;
};
async function readSource(url: string): Promise<SourceState> {
  const client = new Client({
    ...verifiedPostgresConnection(url),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
    application_name: "provena_staging_maintenance_preflight",
  });
  await client.connect();
  try {
    await client.query("begin isolation level repeatable read read only");
    await client.query("set local role provena_migrator");
    const state = await client.query<{
      current_revision: string;
      minimum_runtime_revision: string;
    }>("select * from private.current_schema_state()");
    await client.query("reset role");
    const versions = await client.query<{ version: string }>(
      "select version from supabase_migrations.schema_migrations order by version",
    );
    await client.query("commit");
    if (state.rows.length !== 1) throw failure();
    return {
      currentRevision: state.rows[0]!.current_revision,
      minimumRuntimeRevision: state.rows[0]!.minimum_runtime_revision,
      migrationVersions: versions.rows.map((row) => row.version),
    };
  } finally {
    await client.end();
  }
}
export function protectedBootstrapCurlArguments(
  origin: string,
  route: string,
  output: string,
): string[] {
  if (
    !/^[a-zA-Z0-9-]+[.]vercel[.]app$/.test(origin) ||
    !["/api/health", "/api/ready", "/api/inngest"].includes(route)
  )
    throw failure();
  return [
    "dlx",
    "vercel@59.3.0",
    "curl",
    route,
    "--deployment",
    `https://${origin}`,
    "--",
    "--silent",
    "--show-error",
    "--connect-timeout",
    "10",
    "--max-time",
    "30",
    "--output",
    output,
    "--write-out",
    "%{http_code}",
  ];
}

/** Same authenticated immutable-deployment probe as deploy-staging, with an
 * isolated project link. Uses existing token; never logs in or changes protection. */
async function probeBootstrap(
  origin: string,
  route: string,
  projectId: string,
  environment: Environment,
): Promise<{ status: number; body: unknown }> {
  const directory = await mkdtemp(
    path.join(tmpdir(), "provena-staging-bootstrap-probe-"),
  );
  try {
    await mkdir(path.join(directory, ".vercel"), { mode: 0o700 });
    await writeFile(
      path.join(directory, ".vercel", "project.json"),
      JSON.stringify({ projectId, orgId: environment.VERCEL_ORG_ID }),
      { flag: "wx", mode: 0o600 },
    );
    const output = path.join(directory, "response.json");
    const result = spawnSync(
      "pnpm",
      protectedBootstrapCurlArguments(origin, route, output),
      {
        cwd: directory,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 120_000,
        maxBuffer: 1024 * 1024,
        shell: false,
      },
    );
    if (
      result.status !== 0 ||
      result.error !== undefined ||
      result.signal !== null ||
      !/^\d{3}$/.test(result.stdout.trim())
    )
      throw failure();
    return {
      status: Number(result.stdout.trim()),
      body: JSON.parse(await readFile(output, "utf8")) as unknown,
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const livePorts: StagingMaintenancePorts = {
  fetchApi: fetch,
  probeBootstrap,
  readSource,
  checkedSourceVersions: async (head) =>
    (await readdir(new URL("../../supabase/migrations/", import.meta.url)))
      .filter((name) => /^\d{14}_.+\.sql$/.test(name))
      .map((name) => name.slice(0, 14))
      .filter((version) => version <= head)
      .sort(),
  wait: delay,
};

/** Only restores two recorded staging maintenance deployments. Never migrates or syncs. */
/**
 * The canonical project URL is the only route, except that production web also
 * serves the public workspace origin and its www redirect. This mirrors
 * `production-project-domains.jq`, which the production release checks.
 */
export function maintenanceProjectDomainsMatch(
  project: string,
  value: Record<string, unknown>,
): boolean {
  const pagination = value.pagination;
  if (
    pagination !== undefined &&
    (typeof pagination !== "object" ||
      pagination === null ||
      ((pagination as Record<string, unknown>).next ?? null) !== null)
  )
    return false;
  if (!Array.isArray(value.domains)) return false;
  const domains = value.domains.map(asRecord);
  const names = domains.map((domain) => domain.name);
  const canonical = `${project}.vercel.app`;
  const publicWeb = project === "provena-web-production";
  const allowed = publicWeb
    ? [canonical, "useprovena.ai", "www.useprovena.ai"]
    : [canonical];
  if (
    new Set(names).size !== names.length ||
    !names.includes(canonical) ||
    (publicWeb && !names.includes("useprovena.ai"))
  )
    return false;
  return domains.every((domain) => {
    if (
      !allowed.includes(String(domain.name)) ||
      domain.verified !== true ||
      (domain.gitBranch ?? null) !== null ||
      (domain.customEnvironmentId ?? null) !== null
    )
      return false;
    return domain.name === "www.useprovena.ai"
      ? domain.redirect === "useprovena.ai" && domain.redirectStatusCode === 308
      : domain.redirect === null;
  });
}

export async function prepareStagingMaintenance(
  request: StagingMaintenanceRequest,
  environment: Environment = loadStagingBackupEnvironment(),
  ports: StagingMaintenancePorts = livePorts,
) {
  const env = environment;
  const profile = stagingMaintenanceSourceProfile(
    request.sourceProfile ?? "sending",
  );
  const source = stagingMaintenanceSources[profile];
  const sourceHead = source.head;
  const sourceFloor = source.floor;
  if (
    !maintenanceEnvironmentMatches(
      env.APP_ENV,
      env.GITHUB_REF,
      profile,
      request.projectRef,
      env.APP_VERSION,
    ) ||
    env.INNGEST_ENVIRONMENT !== env.APP_ENV ||
    !/^[a-f0-9]{40}$/.test(env.APP_VERSION ?? "") ||
    !/^[a-z0-9]{20}$/.test(request.projectRef) ||
    request.projectRef !== env.SUPABASE_PROJECT_REF ||
    request.projectRef !==
      (env.APP_ENV === "production"
        ? "rnhlaavrhzcjalzhsomi"
        : stagingMaintenanceProjectRef) ||
    !/^dpl_[a-zA-Z0-9]+$/.test(request.expectedWebDeploymentId) ||
    !/^dpl_[a-zA-Z0-9]+$/.test(request.expectedWorkflowDeploymentId) ||
    request.workersDrained !== true ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/.test(request.maintenanceEvidence) ||
    [
      env.SENDING_RELEASE_ENABLED,
      env.INSTANTLY_PROVIDER_EXECUTION_ENABLED,
      env.SND06_INACTIVE_CAMPAIGN_ENABLED,
      env.TRIAGE_REPLY_SEND_ENABLED,
    ].some((value) => value === "1") ||
    (profile !== "sending" && env.SLACK_CLIENT_APPROVAL_ENABLED === "1")
  )
    throw failure();
  for (const value of [
    env.DIRECT_URL,
    env.SUPABASE_ACCESS_TOKEN,
    env.SUPABASE_ORG_ID,
    env.SUPABASE_REGION,
    env.INNGEST_API_KEY,
    env.VERCEL_TOKEN,
    env.VERCEL_ORG_ID,
    env.VERCEL_WEB_PROJECT_ID,
    env.VERCEL_WORKFLOWS_PROJECT_ID,
    env.VERCEL_WEB_BOOTSTRAP_DEPLOYMENT_ID,
    env.VERCEL_WORKFLOWS_BOOTSTRAP_DEPLOYMENT_ID,
    env.HEALTHCHECK_TOKEN,
  ])
    if (typeof value !== "string" || !value) throw failure();
  const database = new URL(env.DIRECT_URL!);
  const user = decodeURIComponent(database.username);
  if (
    !["postgres:", "postgresql:"].includes(database.protocol) ||
    (database.port !== "" && database.port !== "5432") ||
    database.pathname !== "/postgres" ||
    !database.password ||
    !(
      (database.hostname === `db.${request.projectRef}.supabase.co` &&
        user === "postgres") ||
      (database.hostname.endsWith(".pooler.supabase.com") &&
        user === `postgres.${request.projectRef}`)
    )
  )
    throw failure();
  if (
    env.VERCEL_WEB_PROJECT_ID === env.VERCEL_WORKFLOWS_PROJECT_ID ||
    env.VERCEL_WEB_BOOTSTRAP_DEPLOYMENT_ID ===
      env.VERCEL_WORKFLOWS_BOOTSTRAP_DEPLOYMENT_ID
  )
    throw failure();
  const team = encodeURIComponent(env.VERCEL_ORG_ID!);
  const vercel = (pathname: string) =>
    `https://api.vercel.com${pathname}?teamId=${team}`;
  const get = async (url: string, token: string) => {
    const response = await ports.fetchApi(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30_000),
      redirect: "error",
    });
    if (!response.ok) throw failure();
    return asRecord(await response.json());
  };
  const verifyPlatform = async () => {
    const project = await get(
      `https://api.supabase.com/v1/projects/${request.projectRef}`,
      env.SUPABASE_ACCESS_TOKEN!,
    );
    if (
      project.id !== request.projectRef ||
      project.organization_id !== env.SUPABASE_ORG_ID ||
      project.region !== env.SUPABASE_REGION ||
      project.status !== "ACTIVE_HEALTHY"
    )
      throw failure();
    const auth = await get(
      `https://api.supabase.com/v1/projects/${request.projectRef}/config/auth`,
      env.SUPABASE_ACCESS_TOKEN!,
    );
    const providers = Object.entries(auth).filter(
      ([key]) => key.startsWith("external_") && key.endsWith("_enabled"),
    );
    if (
      !maintenanceAuthUrlsMatch(env.APP_ENV, auth) ||
      auth.hook_before_user_created_enabled !== true ||
      auth.hook_before_user_created_uri !==
        "pg-functions://postgres/private/before_user_created" ||
      providers.length === 0 ||
      providers.some(([, enabled]) => enabled !== false)
    )
      throw failure();
    const app = asRecord(
      (
        await get(
          "https://api.inngest.com/v2/apps/provena-workflows",
          env.INNGEST_API_KEY!,
        )
      ).data,
    );
    if (app.id !== "provena-workflows" || app.isArchived !== true)
      throw failure();
  };
  const verifySource = async () => {
    const source = await ports.readSource(env.DIRECT_URL!);
    if (
      source.currentRevision !== sourceHead ||
      source.minimumRuntimeRevision !== sourceFloor ||
      JSON.stringify(source.migrationVersions) !==
        JSON.stringify(await ports.checkedSourceVersions(sourceHead))
    )
      throw failure();
  };
  const verifyStage = async (
    name: "platform" | "source",
    check: () => Promise<void>,
  ) => {
    try {
      await check();
    } catch {
      throw new Error(`staging_maintenance_preparation_failed:${name}`);
    }
  };
  const runtimes = [
    {
      name: `provena-workflows-${env.APP_ENV}`,
      projectId: env.VERCEL_WORKFLOWS_PROJECT_ID!,
      bootstrap: env.VERCEL_WORKFLOWS_BOOTSTRAP_DEPLOYMENT_ID!,
      expected: request.expectedWorkflowDeploymentId,
      worker: true,
    },
    {
      name: `provena-web-${env.APP_ENV}`,
      projectId: env.VERCEL_WEB_PROJECT_ID!,
      bootstrap: env.VERCEL_WEB_BOOTSTRAP_DEPLOYMENT_ID!,
      expected: request.expectedWebDeploymentId,
      worker: false,
    },
  ];
  const deployment = async (id: string) =>
    get(
      vercel(`/v13/deployments/${encodeURIComponent(id)}`),
      env.VERCEL_TOKEN!,
    );
  const canonical = async (runtime: (typeof runtimes)[number]) =>
    deployment(`${runtime.name}.vercel.app`);
  const checkIdentity = (
    value: Record<string, unknown>,
    runtime: (typeof runtimes)[number],
    expected: string,
  ) => {
    if (
      value.id !== expected ||
      value.projectId !== runtime.projectId ||
      value.name !== runtime.name ||
      value.readyState !== "READY" ||
      value.target !== "production"
    )
      throw failure();
  };
  /**
   * Vercel accepts only a deployment that has served production traffic as a
   * rollback target. A production build recorded before it was promoted is
   * STAGED and must be promoted instead (the 2026-11-30 production window hit
   * 422 here). Any other substate is refused, so the write is chosen from
   * metadata and never by retrying a refused routing request.
   */
  const routingPath = (
    bootstrap: Record<string, unknown>,
    runtime: (typeof runtimes)[number],
  ) => {
    const project = encodeURIComponent(runtime.projectId);
    const target = encodeURIComponent(runtime.bootstrap);
    if (bootstrap.readySubstate === "PROMOTED")
      // https://vercel.com/docs/rest-api/projects/point-production-traffic-to-a-previous-production-deployment-by-id
      return `/v1/projects/${project}/rollback/${target}`;
    if (bootstrap.readySubstate === "STAGED")
      // Points the production domains at an existing production build; never rebuilds.
      return `/v10/projects/${project}/promote/${target}`;
    throw failure();
  };
  const probe = async (
    runtime: (typeof runtimes)[number],
    origin: string,
    route: string,
    status: number,
    expected: unknown,
  ) => {
    const response = await ports.probeBootstrap(
      origin,
      route,
      runtime.projectId,
      env,
    );
    if (
      response.status !== status ||
      !isDeepStrictEqual(response.body, expected)
    )
      throw failure();
  };
  await verifyStage("platform", verifyPlatform);
  await verifyStage("source", verifySource);
  const before: string[] = [];
  // Prove BOTH destinations and source identities before the first traffic mutation.
  for (const runtime of runtimes) {
    const runtimeName = runtime.worker ? "workflow" : "web";
    let stage = "project";
    try {
      const project = await get(
        vercel(`/v9/projects/${encodeURIComponent(runtime.projectId)}`),
        env.VERCEL_TOKEN!,
      );
      if (
        project.id !== runtime.projectId ||
        project.name !== runtime.name ||
        project.accountId !== env.VERCEL_ORG_ID
      )
        throw failure();
      stage = "domain";
      const domainList = await get(
        vercel(`/v9/projects/${encodeURIComponent(runtime.projectId)}/domains`),
        env.VERCEL_TOKEN!,
      );
      if (!maintenanceProjectDomainsMatch(runtime.name, domainList))
        throw failure();
      stage = "bootstrap_identity";
      const bootstrap = await deployment(runtime.bootstrap);
      checkIdentity(bootstrap, runtime, runtime.bootstrap);
      if (
        typeof bootstrap.url !== "string" ||
        !/^[a-zA-Z0-9-]+[.]vercel[.]app$/.test(bootstrap.url)
      )
        throw failure();
      stage = "bootstrap_substate";
      routingPath(bootstrap, runtime);
      stage = "bootstrap_health";
      await probe(runtime, bootstrap.url, "/api/health", 200, { status: "ok" });
      stage = "bootstrap_readiness";
      await probe(runtime, bootstrap.url, "/api/ready", 503, {
        reason: "initializing",
        status: "unavailable",
      });
      stage = "bootstrap_registry";
      if (runtime.worker)
        await probe(runtime, bootstrap.url, "/api/inngest", 503, {
          status: "unavailable",
        });
      stage = "canonical_identity";
      const source = await canonical(runtime);
      if (source.id !== runtime.bootstrap && source.id !== runtime.expected)
        throw failure();
      checkIdentity(source, runtime, String(source.id));
      before.push(String(source.id));
      if (source.id !== runtime.bootstrap) {
        stage = "source_readiness_fetch";
        const response = await ports.fetchApi(
          `https://${runtime.name}.vercel.app/api/ready`,
          {
            headers: { Authorization: `Bearer ${env.HEALTHCHECK_TOKEN}` },
            signal: AbortSignal.timeout(30_000),
            redirect: "error",
          },
        );
        if (!response.ok) {
          stage = `source_readiness_http_${response.status}`;
          throw failure();
        }
        const readiness = asRecord(await response.json());
        stage = "source_readiness_status";
        if (readiness.status !== "ready") throw failure();
        stage = "source_readiness_schema";
        if (readiness.schemaRevision !== sourceHead) throw failure();
        stage = "source_readiness_floor";
        if (readiness.minimumRuntimeSchemaRevision !== sourceFloor)
          throw failure();
        stage = "source_readiness_runtime_minimum";
        if (
          !maintenanceRuntimeWindowMatches(
            profile,
            env.APP_ENV,
            runtime.worker,
            readiness.runtimeMinimumSchemaRevision,
            readiness.runtimeMaximumSchemaRevision,
          )
        )
          throw failure();
        stage = "source_readiness_sending_release";
        if (
          readiness.sendingReleaseEnabled !==
          (profile !== "sending" &&
            profile !== "submissions" &&
            profile !== "client_mailbox_staging" &&
            // Staging serves LinkedIn with sending closed; production serves
            // it with sending open, like the client-mailbox source.
            ((profile !== "linkedin" && profile !== "runtime_20261129") ||
              env.APP_ENV === "production"))
        )
          throw failure();
      }
    } catch {
      throw new Error(
        `staging_maintenance_preparation_failed:${runtimeName}_${stage}`,
      );
    }
  }
  for (const [index, runtime] of runtimes.entries()) {
    const runtimeName = runtime.worker ? "workflow" : "web";
    let stage = "platform";
    try {
      await verifyPlatform();
      stage = "source";
      await verifySource();
      stage = "identity";
      const current = await canonical(runtime);
      if (current.id !== before[index]) throw failure();
      checkIdentity(current, runtime, String(current.id));
      if (current.id !== runtime.bootstrap) {
        // Re-read the bootstrap so the write matches its substate right now.
        stage = "bootstrap_identity";
        const bootstrap = await deployment(runtime.bootstrap);
        checkIdentity(bootstrap, runtime, runtime.bootstrap);
        stage = "bootstrap_substate";
        const pathname = routingPath(bootstrap, runtime);
        stage = "request";
        const response = await ports.fetchApi(vercel(pathname), {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.VERCEL_TOKEN}`,
            "Content-Type": "application/json",
          },
          signal: AbortSignal.timeout(30_000),
          redirect: "error",
        });
        if (!response.ok) {
          // Never retry an ambiguous routing mutation blindly; name the status.
          stage = `http_${response.status}`;
          throw failure();
        }
      }
      stage = "confirmation";
      let verified = false;
      for (let attempt = 0; attempt < 12; attempt++) {
        const current = await canonical(runtime);
        if (current.id === runtime.bootstrap) {
          checkIdentity(current, runtime, runtime.bootstrap);
          verified = true;
          break;
        }
        if (current.id !== before[index]) {
          stage = "confirmation_raced";
          throw failure();
        }
        if (attempt < 11) await ports.wait(5_000);
      }
      if (!verified) throw failure();
    } catch {
      throw new Error(
        `staging_maintenance_preparation_failed:${runtimeName}_routing_${stage}`,
      );
    }
  }
  await verifyStage("source", verifySource);
  try {
    await verifyStagingMaintenance(env, ports.fetchApi);
  } catch {
    throw new Error("staging_maintenance_preparation_failed:maintenance_state");
  }
  return {
    status: "maintenance_ready",
    projectRef: request.projectRef,
    gitSha: env.APP_VERSION,
    sourceHead,
    sourceFloor,
    sourceProfile: profile,
    previousWorkflowDeploymentId: before[0],
    previousWebDeploymentId: before[1],
    workflowDeploymentId: runtimes[0]!.bootstrap,
    webDeploymentId: runtimes[1]!.bootstrap,
    maintenanceEvidence: request.maintenanceEvidence,
    databaseMutated: false,
    backupRequired: true,
  } as const;
}
