import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { loadScopedSendingHealthEnvironment } from "../../packages/config/src/scoped-sending-health.js";
import {
  loadScopedSendingAuthorityRuntimeConfig,
  type ScopedOperatorClient,
} from "./scoped-sending-authority.js";
import {
  loadSendingReleaseAuthorityConfig,
  sendingReleaseAuthorityClientConfig,
  type SendingReleaseAuthorityConfig,
} from "./sending-release-authority.js";
import {
  observeEmptyScopedSendingCampaign,
  readScopedSendingWorkspace,
} from "./scoped-sending-empty-campaign-proof.js";

const failure = "Scoped sending calendar operation failed.";
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const uuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
    value,
  );
const exact = (row: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(row).length === keys.length &&
  keys.every((key) => Object.hasOwn(row, key));

export function parseScopedSendingCalendarRequest(value: unknown) {
  const row = object(value),
    request = object(row?.request);
  if (row?.operation === "restore_calendar")
    return exact(row, ["operation", "grantId"]) && uuid(row.grantId)
      ? { operation: "restore_calendar" as const, grantId: row.grantId }
      : null;
  if (
    !row ||
    !request ||
    !exact(row, [
      "operation",
      "actorMemberId",
      "actorAuthUserId",
      "idempotencyKey",
      "correlationId",
      "request",
    ]) ||
    ![
      row.actorMemberId,
      row.actorAuthUserId,
      row.idempotencyKey,
      row.correlationId,
    ].every(uuid) ||
    row.operation !== "amend_calendar" ||
    !exact(request, ["grantId", "timeZone", "providerCredentialSha256"]) ||
    !uuid(request.grantId) ||
    request.timeZone !== "Asia/Tokyo" ||
    typeof request.providerCredentialSha256 !== "string" ||
    !/^sha256:[a-f0-9]{64}$/.test(request.providerCredentialSha256)
  )
    return null;
  return {
    operation: "amend_calendar" as const,
    actorMemberId: row.actorMemberId as string,
    actorAuthUserId: row.actorAuthUserId as string,
    idempotencyKey: row.idempotencyKey as string,
    correlationId: row.correlationId as string,
    request: {
      grantId: request.grantId,
      timeZone: "Asia/Tokyo" as const,
      providerCredentialSha256: request.providerCredentialSha256,
    },
  };
}

type CalendarConfig = SendingReleaseAuthorityConfig &
  Readonly<{ apiKey?: string | undefined }>;
type Dependencies = Readonly<{
  createClient?: (config: CalendarConfig) => ScopedOperatorClient;
  fetchApi?: typeof fetch;
  now?: () => number;
}>;

/** Local-only, same-grant pre-dispatch amendment. SQL owns policy CAS and dates;
 * the operator contributes only fresh evidence from the existing read adapter. */
export async function executeScopedSendingCalendar(
  config: CalendarConfig,
  input: unknown,
  dependencies: Dependencies = {},
) {
  const request = parseScopedSendingCalendarRequest(input);
  try {
    if (
      config.environment !== "local" ||
      !request ||
      (request.operation === "amend_calendar" &&
        (!config.apiKey ||
          request.request.providerCredentialSha256 !==
            `sha256:${createHash("sha256").update(config.apiKey).digest("hex")}`))
    )
      throw new Error(failure);
    loadSendingReleaseAuthorityConfig("local", {
      DIRECT_URL: config.directUrl,
    });
  } catch {
    throw new Error(failure);
  }
  if (!request) throw new Error(failure);
  const rawClient = dependencies.createClient
    ? null
    : new Client(sendingReleaseAuthorityClientConfig(config.directUrl));
  const client: ScopedOperatorClient = dependencies.createClient?.(config) ?? {
    connect: async () => {
      await rawClient!.connect();
    },
    end: async () => {
      await rawClient!.end();
    },
    query: (sql, values) =>
      rawClient!.query(sql, values === undefined ? undefined : [...values]),
  };
  const args =
    request.operation === "amend_calendar"
      ? [
          JSON.stringify(request.request),
          request.actorMemberId,
          request.actorAuthUserId,
          request.idempotencyKey,
          request.correlationId,
        ]
      : [];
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
  let connected = false;
  try {
    await client.connect();
    connected = true;
    if (request.operation === "restore_calendar") {
      const result = await rpc(
        "select private.restore_expired_scoped_sending_calendar($1::uuid) as result",
        [request.grantId],
      );
      if (
        result?.schemaVersion !== 1 ||
        !["restored", "replayed", "not_due", "conflict"].includes(
          String(result.outcome),
        )
      )
        throw new Error(failure);
      return {
        outcome: result.outcome as
          "restored" | "replayed" | "not_due" | "conflict",
        grantId: request.grantId,
      };
    }
    const prepared = await rpc(
      "select private.prepare_scoped_sending_calendar($1::jsonb,$2::uuid,$3::uuid,$4::uuid,$5::uuid) as result",
      args,
    );
    if (
      prepared?.schemaVersion !== 1 ||
      !uuid(prepared.calendarId) ||
      prepared.grantId !== request.request.grantId ||
      !uuid(prepared.providerCampaignId)
    )
      throw new Error(failure);
    const receipt = (outcome: "amended" | "replayed") => ({
      outcome,
      calendarId: prepared.calendarId as string,
      grantId: request.request.grantId,
      providerCampaignId: prepared.providerCampaignId as string,
    });
    if (prepared.outcome === "replayed") return receipt("replayed");
    if (
      prepared.outcome !== "ready" ||
      !uuid(prepared.campaignId) ||
      !uuid(prepared.sendingInboxId) ||
      !uuid(prepared.providerConnectionId) ||
      !uuid(prepared.sourceVersionId) ||
      !uuid(prepared.providerWorkspaceKey) ||
      prepared.providerCredentialSha256 !==
        request.request.providerCredentialSha256
    )
      throw new Error(failure);
    const fetchApi = dependencies.fetchApi ?? fetch;
    const workspace = await readScopedSendingWorkspace(
      config.apiKey!,
      fetchApi,
    );
    if (workspace !== prepared.providerWorkspaceKey) throw new Error(failure);
    const observation = await observeEmptyScopedSendingCampaign(
      prepared,
      prepared,
      {
        proofId: prepared.calendarId,
        correlationId: request.correlationId,
        apiKey: config.apiKey!,
        fetchApi,
        now: dependencies.now ?? Date.now,
        admitHistory: async () => {
          const result = await rpc(
            "select private.admit_scoped_sending_calendar_history($1::uuid,$2::jsonb,$3::uuid,$4::uuid,$5::uuid,$6::uuid) as result",
            [prepared.calendarId, ...args],
          );
          if (result?.schemaVersion !== 1 || result.outcome !== "admitted")
            throw new Error(failure);
        },
        recordHistoryCooldown: async (milliseconds) => {
          const result = await rpc(
            "select private.record_scoped_sending_calendar_history_cooldown($1::uuid,$2::jsonb,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::integer) as result",
            [prepared.calendarId, ...args, milliseconds],
          );
          if (result?.schemaVersion !== 1 || result.outcome !== "recorded")
            throw new Error(failure);
        },
      },
    );
    const result = await rpc(
      "select private.finish_scoped_sending_calendar($1::uuid,$2::jsonb,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::jsonb) as result",
      [prepared.calendarId, ...args, JSON.stringify(observation)],
    );
    if (
      result?.schemaVersion !== 1 ||
      !["amended", "replayed"].includes(String(result.outcome)) ||
      result.calendarId !== prepared.calendarId ||
      result.grantId !== prepared.grantId ||
      result.providerCampaignId !== prepared.providerCampaignId
    )
      throw new Error(failure);
    return receipt(result.outcome as "amended" | "replayed");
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
      environment !== "local" ||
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
    const config = {
      ...loadScopedSendingAuthorityRuntimeConfig("local"),
      apiKey,
    };
    const result = await executeScopedSendingCalendar(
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
