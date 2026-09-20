import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { projectSendingConnectionProbe } from "@provena/application";
import { loadScopedSendingHealthEnvironment } from "../../packages/config/src/scoped-sending-health.js";
import {
  sendingReleaseAuthorityClientConfig,
  type SendingReleaseAuthorityConfig,
} from "./sending-release-authority.js";
import type { ScopedOperatorClient } from "./scoped-sending-authority.js";
import {
  scopedSendingStagingProjectRef as scopedSendingHealthProjectRef,
  validScopedSendingStagingDatabaseUrl as validStagingDatabaseUrl,
  loadScopedSendingStagingTargetConfig,
} from "./scoped-sending-staging-target.js";

const failure = "Scoped staging health probe failed.";
const uuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
    value,
  );
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

export type ScopedSendingHealthRequest = Readonly<{
  projectRef: string;
  campaignId: string;
  sendingInboxId: string;
  providerConnectionId: string;
  providerWorkspaceKey: string;
  providerCredentialSha256: string;
  actorMemberId: string;
  actorAuthUserId: string;
  correlationId: string;
}>;

export function parseScopedSendingHealthRequest(
  value: unknown,
): ScopedSendingHealthRequest | null {
  const row = object(value);
  const keys = [
    "projectRef",
    "campaignId",
    "sendingInboxId",
    "providerConnectionId",
    "providerWorkspaceKey",
    "providerCredentialSha256",
    "actorMemberId",
    "actorAuthUserId",
    "correlationId",
  ];
  if (
    !row ||
    Object.keys(row).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(row, key)) ||
    ![
      row.campaignId,
      row.sendingInboxId,
      row.providerConnectionId,
      row.actorMemberId,
      row.actorAuthUserId,
      row.correlationId,
    ].every(uuid) ||
    typeof row.projectRef !== "string" ||
    !/^[a-z0-9]{20}$/.test(row.projectRef) ||
    typeof row.providerWorkspaceKey !== "string" ||
    !row.providerWorkspaceKey ||
    row.providerWorkspaceKey.length > 200 ||
    row.providerWorkspaceKey.trim() !== row.providerWorkspaceKey ||
    typeof row.providerCredentialSha256 !== "string" ||
    !/^sha256:[a-f0-9]{64}$/.test(row.providerCredentialSha256)
  )
    return null;
  return row as ScopedSendingHealthRequest;
}

export function validateScopedSendingHealthEnvironment(
  env: ReturnType<typeof loadScopedSendingHealthEnvironment>,
) {
  const target = loadScopedSendingStagingTargetConfig({
    DIRECT_URL: env.directUrl,
    SUPABASE_PROJECT_REF: env.projectRef,
    SUPABASE_REGION: env.region,
  });
  // Gate slot 1 is web intent admission. Provider execution stays closed, so
  // allowing normal reviewed Resume here cannot dispatch a queued command.
  if (
    !env.apiKey ||
    env.githubActions !== "true" ||
    env.githubEventName !== "workflow_dispatch" ||
    env.githubRef !== "refs/heads/main" ||
    env.githubRepository !== "provena-eng/provena-os" ||
    env.githubEnvironment !== "staging" ||
    env.positiveGates.length !== 4 ||
    env.positiveGates.some(
      (value, index) =>
        value !== undefined &&
        value !== "" &&
        value !== "0" &&
        !(index === 1 && value === "1"),
    )
  )
    throw new Error(failure);
  return {
    apiKey: env.apiKey,
    projectRef: scopedSendingHealthProjectRef,
    ...target,
  };
}

/** Restrict the existing adapter physically to exactly one read. Redirects cannot
 * carry the bearer credential to another endpoint or host. No SDK retry may pass. */
export function scopedHealthProbeFetch(fetchApi: typeof fetch): typeof fetch {
  let called = false;
  return async (input, init) => {
    const request = new Request(input, init);
    if (
      called ||
      request.method !== "GET" ||
      request.url !==
        "https://api.instantly.ai/api/v2/workspace-billing/plan-details"
    )
      throw new Error(failure);
    called = true;
    return fetchApi(new Request(request, { redirect: "error" }));
  };
}

type ProbeConfig = SendingReleaseAuthorityConfig &
  Readonly<{ apiKey: string; projectRef: string }>;
type Dependencies = Readonly<{
  createClient?: (config: ProbeConfig) => ScopedOperatorClient;
  fetchApi?: typeof fetch;
  now?: () => number;
}>;

export async function executeScopedSendingHealthProbe(
  config: ProbeConfig,
  input: unknown,
  dependencies: Dependencies = {},
) {
  const request = parseScopedSendingHealthRequest(input);
  if (
    !request ||
    config.environment !== "staging" ||
    config.projectRef !== scopedSendingHealthProjectRef ||
    !validStagingDatabaseUrl(config.directUrl) ||
    config.projectRef !== request.projectRef ||
    `sha256:${createHash("sha256").update(config.apiKey).digest("hex")}` !==
      request.providerCredentialSha256
  )
    throw new Error(failure);
  const defaultClient = () => {
    const pg = new Client(
      sendingReleaseAuthorityClientConfig(config.directUrl),
    );
    return {
      connect: async () => {
        await pg.connect();
      },
      end: async () => {
        await pg.end();
      },
      query: async (sql: string, values?: readonly unknown[]) =>
        pg.query(sql, values === undefined ? undefined : [...values]),
    };
  };
  const client: ScopedOperatorClient =
    dependencies.createClient?.(config) ?? defaultClient();
  const now = dependencies.now ?? Date.now;
  let connected = false;
  const rpc = async (sql: string, values: readonly unknown[]) => {
    await client.query("begin");
    try {
      await client.query("set local role provena_release_operator");
      await client.query("set local search_path = ''");
      await client.query("set local lock_timeout = '2s'");
      await client.query("set local statement_timeout = '10s'");
      const response = await client.query(sql, values);
      if (response.rows.length !== 1) throw new Error(failure);
      await client.query("commit");
      return object(response.rows[0]?.result);
    } catch {
      await client.query("rollback").catch(() => undefined);
      throw new Error(failure);
    }
  };
  try {
    await client.connect();
    connected = true;
    const prepared = await rpc(
      "select private.prepare_scoped_sending_health_probe($1::jsonb) as result",
      [JSON.stringify(request)],
    );
    if (
      prepared?.schemaVersion !== 1 ||
      prepared.outcome !== "ready" ||
      !uuid(prepared.probeId) ||
      typeof prepared.expiresAt !== "string"
    )
      throw new Error(failure);
    const expires = Date.parse(prepared.expiresAt);
    const started = now();
    if (
      !Number.isFinite(expires) ||
      expires <= started ||
      expires > started + 90_000
    )
      throw new Error(failure);
    const { createInstantlySendingInfrastructure } =
      await import("@provena/integrations/outreach/instantly");
    const provider = createInstantlySendingInfrastructure({
      apiKey: config.apiKey,
      fetchApi: scopedHealthProbeFetch(dependencies.fetchApi ?? fetch),
      telemetry: { record: () => undefined },
    });
    const result = await provider.probe({
      correlationId: request.correlationId,
      providerConnectionId: request.providerConnectionId,
      deadline: new Date(Math.min(expires, started + 15_000)),
      idempotencyKey: `scoped-health:${prepared.probeId}`,
      reconciliationTag: `scoped-health:${prepared.probeId}`,
    });
    if (now() >= expires) throw new Error(failure);
    const { probe } = projectSendingConnectionProbe(result);
    const finished = await rpc(
      "select private.finish_scoped_sending_health_probe($1::uuid,$2::jsonb,$3::jsonb) as result",
      [prepared.probeId, JSON.stringify(request), JSON.stringify(probe)],
    );
    if (
      finished?.schemaVersion !== 1 ||
      finished.outcome !== "recorded" ||
      finished.providerConnectionId !== request.providerConnectionId ||
      finished.status !== probe.status
    )
      throw new Error(failure);
    return Object.freeze({
      outcome: "recorded" as const,
      providerConnectionId: request.providerConnectionId,
      status: probe.status,
      correlationId: request.correlationId,
    });
  } catch {
    throw new Error(failure);
  } finally {
    if (connected) await client.end().catch(() => undefined);
  }
}

async function main() {
  try {
    if (
      process.argv.length !== 6 ||
      process.argv[2] !== "--environment" ||
      process.argv[3] !== "staging" ||
      process.argv[4] !== "--request-file"
    )
      throw new Error(failure);
    const file = process.argv[5]!;
    const info = await lstat(file);
    if (
      !info.isFile() ||
      info.isSymbolicLink() ||
      (info.mode & 0o077) !== 0 ||
      info.size > 16_384
    )
      throw new Error(failure);
    const config = validateScopedSendingHealthEnvironment(
      loadScopedSendingHealthEnvironment(),
    );
    const result = await executeScopedSendingHealthProbe(
      config,
      JSON.parse(await readFile(file, "utf8")),
    );
    process.stdout.write(`${JSON.stringify(result)}\n`);
    if (result.status !== "connected") process.exitCode = 1;
  } catch {
    process.stderr.write(`${failure}\n`);
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  void main();
