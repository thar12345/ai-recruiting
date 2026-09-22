import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import {
  observeEmptyScopedSendingCampaign,
  readScopedSendingWorkspace,
} from "./scoped-sending-empty-campaign-proof.js";
export {
  scopedAdoptionFetch,
  exhaustEmptyAdoptionInventory,
} from "./scoped-sending-empty-campaign-proof.js";
import { loadScopedSendingHealthEnvironment } from "../../packages/config/src/scoped-sending-health.js";
import {
  parseScopedSendingOperatorRequest,
  loadScopedSendingAuthorityRuntimeConfig,
  type ScopedOperatorClient,
} from "./scoped-sending-authority.js";
import {
  sendingReleaseAuthorityClientConfig,
  loadSendingReleaseAuthorityConfig,
  type SendingReleaseAuthorityConfig,
} from "./sending-release-authority.js";
import {
  loadScopedSendingStagingTargetConfig,
  scopedSendingStagingProjectRef,
} from "./scoped-sending-staging-target.js";

const failure = "Scoped sending adoption failed.";
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const uuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
    value,
  );

type AdoptionConfig = SendingReleaseAuthorityConfig &
  Readonly<{ apiKey: string }>;
type Dependencies = Readonly<{
  createClient?: (config: AdoptionConfig) => ScopedOperatorClient;
  fetchApi?: typeof fetch;
  now?: () => number;
}>;

/** Performs provider reads only. Protected SQL owns the short lease and atomic
 * binding to the already confirmed create; this command creates no provider effect. */
export async function executeScopedSendingAdoption(
  config: AdoptionConfig,
  input: unknown,
  dependencies: Dependencies = {},
) {
  try {
    if (config.environment === "local")
      loadSendingReleaseAuthorityConfig("local", {
        DIRECT_URL: config.directUrl,
      });
    else if (config.environment === "staging")
      loadScopedSendingStagingTargetConfig({
        DIRECT_URL: config.directUrl,
        SUPABASE_PROJECT_REF: scopedSendingStagingProjectRef,
        SUPABASE_REGION: "us-east-1",
      });
  } catch {
    throw new Error(failure);
  }
  const request = parseScopedSendingOperatorRequest(input);
  if (
    !request ||
    request.operation !== "approve" ||
    !["local", "staging"].includes(config.environment) ||
    !config.apiKey ||
    request.scope.providerCredentialSha256 !==
      `sha256:${createHash("sha256").update(config.apiKey).digest("hex")}`
  )
    throw new Error(failure);
  const defaultClient = () => {
    const client = new Client(
      sendingReleaseAuthorityClientConfig(config.directUrl),
    );
    return {
      connect: async () => {
        await client.connect();
      },
      end: async () => {
        await client.end();
      },
      query: async (sql: string, values?: readonly unknown[]) =>
        client.query(sql, values === undefined ? undefined : [...values]),
    };
  };
  const client = dependencies.createClient?.(config) ?? defaultClient();
  const now = dependencies.now ?? Date.now;
  let connected = false;
  const args = [
    JSON.stringify(request.scope),
    request.actorMemberId,
    request.actorAuthUserId,
    request.idempotencyKey,
    request.correlationId,
  ];
  const rpc = async (sql: string, values: readonly unknown[]) => {
    await client.query("begin");
    try {
      await client.query("set local role provena_release_operator");
      await client.query("set local search_path = ''");
      await client.query("set local lock_timeout = '2s'");
      await client.query("set local statement_timeout = '10s'");
      const result = await client.query(sql, values);
      if (result.rows.length !== 1) throw new Error(failure);
      await client.query("commit");
      return object(result.rows[0]?.result);
    } catch {
      await client.query("rollback").catch(() => undefined);
      throw new Error(failure);
    }
  };
  try {
    await client.connect();
    connected = true;
    let prepared = await rpc(
      "select private.prepare_scoped_sending_adoption($1::jsonb,$2::uuid,$3::uuid,$4::uuid,$5::uuid) as result",
      args,
    );
    if (
      prepared?.schemaVersion === 1 &&
      prepared.outcome === "replayed" &&
      uuid(prepared.grantId) &&
      uuid(prepared.providerCampaignId)
    )
      return {
        outcome: "replayed" as const,
        grantId: prepared.grantId,
        providerCampaignId: prepared.providerCampaignId,
      };
    if (
      prepared?.schemaVersion !== 1 ||
      !["ready", "workspace_required"].includes(String(prepared.outcome))
    )
      throw new Error(failure);
    const workspace = await readScopedSendingWorkspace(
      config.apiKey,
      dependencies.fetchApi ?? fetch,
    );
    if (workspace !== request.scope.providerWorkspaceKey)
      throw new Error(failure);
    const binding = await rpc(
      "select private.bind_scoped_sending_adoption_workspace($1::jsonb,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::text) as result",
      [...args, workspace],
    );
    if (
      binding?.schemaVersion !== 1 ||
      !["bound", "replayed"].includes(String(binding.outcome))
    )
      throw new Error(failure);
    if (prepared.outcome === "workspace_required")
      prepared = await rpc(
        "select private.prepare_scoped_sending_adoption($1::jsonb,$2::uuid,$3::uuid,$4::uuid,$5::uuid) as result",
        args,
      );
    if (!prepared || !uuid(prepared.adoptionId)) throw new Error(failure);
    const observation = await observeEmptyScopedSendingCampaign(
      prepared,
      request.scope,
      {
        proofId: prepared.adoptionId,
        correlationId: request.correlationId,
        apiKey: config.apiKey,
        fetchApi: dependencies.fetchApi ?? fetch,
        now,
        admitHistory: async () => {
          const result = await rpc(
            "select private.admit_scoped_sending_adoption_history($1::uuid,$2::jsonb,$3::uuid,$4::uuid,$5::uuid,$6::uuid) as result",
            [prepared.adoptionId, ...args],
          );
          if (result?.schemaVersion !== 1 || result.outcome !== "admitted")
            throw new Error(failure);
        },
        recordHistoryCooldown: async (milliseconds) => {
          const result = await rpc(
            "select private.record_scoped_sending_adoption_history_cooldown($1::uuid,$2::jsonb,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::integer) as result",
            [prepared.adoptionId, ...args, milliseconds],
          );
          if (result?.schemaVersion !== 1 || result.outcome !== "recorded")
            throw new Error(failure);
        },
      },
    );
    const result = await rpc(
      "select private.finish_scoped_sending_adoption($1::uuid,$2::jsonb,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::jsonb) as result",
      [prepared.adoptionId, ...args, JSON.stringify(observation)],
    );
    if (
      result?.schemaVersion !== 1 ||
      !["approved", "replayed"].includes(String(result.outcome)) ||
      !uuid(result.grantId) ||
      result.providerCampaignId !== prepared.providerCampaignId
    )
      throw new Error(failure);
    return {
      outcome: result.outcome as "approved" | "replayed",
      grantId: result.grantId,
      providerCampaignId: prepared.providerCampaignId,
    };
  } catch {
    throw new Error(failure);
  } finally {
    if (connected) await client.end().catch(() => undefined);
  }
}

async function main() {
  try {
    const [flag, environment, fileFlag, file] = process.argv.slice(2);
    if (
      process.argv.length !== 6 ||
      flag !== "--environment" ||
      !["local", "staging"].includes(environment ?? "") ||
      fileFlag !== "--request-file" ||
      !file
    )
      throw new Error(failure);
    const info = await lstat(file);
    if (
      !info.isFile() ||
      info.isSymbolicLink() ||
      (info.mode & 0o077) !== 0 ||
      info.size > 65536
    )
      throw new Error(failure);
    const apiKey = loadScopedSendingHealthEnvironment().apiKey;
    if (!apiKey) throw new Error(failure);
    const config = {
      ...loadScopedSendingAuthorityRuntimeConfig(
        environment as "local" | "staging",
      ),
      apiKey,
    };
    const result = await executeScopedSendingAdoption(
      config,
      JSON.parse(await readFile(file, "utf8")),
    );
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch {
    process.stderr.write(`${failure}\n`);
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  void main();
