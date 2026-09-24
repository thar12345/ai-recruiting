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
import { readScopedSendingWorkspace } from "./scoped-sending-empty-campaign-proof.js";

const failure = "Sending mailbox identity alignment failed.";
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
const positiveInteger = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[1-9][0-9]{0,18}$/.test(value) &&
  BigInt(value) <= 9223372036854775807n;
const name = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= 60;

export function parseSendingMailboxIdentityAlignmentRequest(value: unknown) {
  const row = object(value),
    request = object(row?.request);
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
    row.operation !== "align_mailbox_identity" ||
    ![
      row.actorMemberId,
      row.actorAuthUserId,
      row.idempotencyKey,
      row.correlationId,
    ].every(uuid) ||
    !exact(request, ["grantId", "providerCredentialSha256"]) ||
    !uuid(request.grantId) ||
    typeof request.providerCredentialSha256 !== "string" ||
    !/^sha256:[a-f0-9]{64}$/.test(request.providerCredentialSha256)
  )
    return null;
  return {
    actorMemberId: row.actorMemberId as string,
    actorAuthUserId: row.actorAuthUserId as string,
    idempotencyKey: row.idempotencyKey as string,
    correlationId: row.correlationId as string,
    request: {
      grantId: request.grantId,
      providerCredentialSha256: request.providerCredentialSha256,
    },
  };
}

type Config = SendingReleaseAuthorityConfig & Readonly<{ apiKey: string }>;
type Dependencies = Readonly<{
  createClient?: (config: Config) => ScopedOperatorClient;
  fetchApi?: typeof fetch;
  now?: () => number;
}>;

/** Aligns only the existing scoped mailbox's frozen first/last name. SQL grants
 * one dispatch and retains uncertainty; retries can observe but never re-PATCH. */
export async function executeSendingMailboxIdentityAlignment(
  config: Config,
  input: unknown,
  dependencies: Dependencies = {},
) {
  const request = parseSendingMailboxIdentityAlignmentRequest(input);
  try {
    if (
      config.environment !== "local" ||
      !request ||
      !config.apiKey ||
      request.request.providerCredentialSha256 !==
        `sha256:${createHash("sha256").update(config.apiKey).digest("hex")}`
    )
      throw new Error(failure);
    loadSendingReleaseAuthorityConfig("local", {
      DIRECT_URL: config.directUrl,
    });
  } catch {
    throw new Error(failure);
  }
  if (!request) throw new Error(failure);
  const raw = dependencies.createClient
    ? null
    : new Client(sendingReleaseAuthorityClientConfig(config.directUrl));
  const client: ScopedOperatorClient = dependencies.createClient?.(config) ?? {
    connect: async () => {
      await raw!.connect();
    },
    end: async () => {
      await raw!.end();
    },
    query: (sql, values) =>
      raw!.query(sql, values === undefined ? undefined : [...values]),
  };
  const actorArgs = [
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
  let connected = false;
  try {
    await client.connect();
    connected = true;
    const prepared = await rpc(
      "select private.prepare_sending_mailbox_identity_alignment($1::jsonb,$2::uuid,$3::uuid,$4::uuid,$5::uuid) as result",
      [JSON.stringify(request.request), ...actorArgs],
    );
    if (
      prepared?.schemaVersion !== 1 ||
      !uuid(prepared.alignmentId) ||
      prepared.grantId !== request.request.grantId ||
      !uuid(prepared.sendingInboxId)
    )
      throw new Error(failure);
    const receipt = (outcome: "confirmed" | "replayed") => ({
      outcome,
      alignmentId: prepared.alignmentId as string,
      grantId: request.request.grantId,
      sendingInboxId: prepared.sendingInboxId as string,
    });
    if (prepared.outcome === "replayed") return receipt("replayed");
    if (
      prepared.outcome !== "ready" ||
      !["perform", "reconcile_only"].includes(String(prepared.mode)) ||
      !uuid(prepared.providerConnectionId) ||
      !uuid(prepared.providerWorkspaceKey) ||
      !positiveInteger(prepared.identityRevision) ||
      !positiveInteger(prepared.claimGeneration) ||
      typeof prepared.expiresAt !== "string" ||
      typeof prepared.mailboxEmail !== "string" ||
      !/^[^\s@]+@[^\s@]+$/.test(prepared.mailboxEmail) ||
      !name(prepared.firstName) ||
      !name(prepared.lastName)
    )
      throw new Error(failure);
    const mailboxEmail = prepared.mailboxEmail,
      firstName = prepared.firstName,
      lastName = prepared.lastName;
    const now = dependencies.now ?? Date.now;
    const startedAt = now();
    let deadline = Date.parse(prepared.expiresAt);
    const current = () => {
      const time = now();
      if (
        !Number.isFinite(time) ||
        time < startedAt ||
        !Number.isFinite(deadline) ||
        time >= deadline
      )
        throw new Error(failure);
      return time;
    };
    if (!Number.isFinite(startedAt) || deadline > startedAt + 60_000)
      throw new Error(failure);
    current();
    let workspaceReads = 0,
      accountReads = 0,
      patchCalls = 0,
      patchAdmitted = false;
    const fetchApi = dependencies.fetchApi ?? fetch;
    const boundedFetch: typeof fetch = async (input, init) => {
      current();
      const outbound = new Request(input, init),
        url = new URL(outbound.url);
      if (url.origin !== "https://api.instantly.ai" || url.search)
        throw new Error(failure);
      if (
        outbound.method === "GET" &&
        url.pathname === "/api/v2/workspaces/current"
      ) {
        if (++workspaceReads !== 1) throw new Error(failure);
      } else if (
        decodeURIComponent(url.pathname) === `/api/v2/accounts/${mailboxEmail}`
      ) {
        if (outbound.method === "GET") {
          if (++accountReads > 2) throw new Error(failure);
        } else if (outbound.method === "PATCH") {
          const body = object(await outbound.clone().json());
          if (
            !patchAdmitted ||
            ++patchCalls !== 1 ||
            !body ||
            !exact(body, ["first_name", "last_name"]) ||
            body.first_name !== firstName ||
            body.last_name !== lastName
          )
            throw new Error(failure);
          patchAdmitted = false;
        } else throw new Error(failure);
      } else throw new Error(failure);
      const remaining = deadline - current();
      return fetchApi(
        new Request(outbound, {
          redirect: "error",
          signal: AbortSignal.any([
            outbound.signal,
            AbortSignal.timeout(
              Math.max(1, Math.min(10_000, Math.floor(remaining))),
            ),
          ]),
        }),
      );
    };
    if (
      (await readScopedSendingWorkspace(config.apiKey, boundedFetch)) !==
      prepared.providerWorkspaceKey
    )
      throw new Error(failure);
    current();
    const { createInstantlySendingInfrastructure } =
      await import("@provena/integrations/outreach/instantly");
    const provider = createInstantlySendingInfrastructure({
      apiKey: config.apiKey,
      fetchApi: boundedFetch,
      now,
      telemetry: { record: () => undefined },
    });
    const context = () => ({
      correlationId: request.correlationId,
      deadline: new Date(deadline),
      idempotencyKey: `v1|instantly_mailbox_alignment|${prepared.alignmentId}`,
      providerConnectionId: prepared.providerConnectionId as string,
      reconciliationTag: prepared.alignmentId as string,
    });
    const matches = async () => {
      current();
      const observed = await provider.readMailboxes(
        { emails: [mailboxEmail] },
        context(),
      );
      current();
      if (
        observed.outcome !== "accepted" ||
        observed.value.length !== 1 ||
        observed.value[0]?.email !== mailboxEmail
      )
        throw new Error(failure);
      return (
        observed.value[0].firstName.trim() === firstName.trim() &&
        observed.value[0].lastName.trim() === lastName.trim()
      );
    };
    const fencedArgs = [
      prepared.alignmentId,
      ...actorArgs,
      prepared.claimGeneration,
    ];
    if (!(await matches())) {
      if (prepared.mode !== "perform") throw new Error(failure);
      const admission = await rpc(
        "select private.admit_sending_mailbox_identity_alignment($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::bigint) as result",
        fencedArgs,
      );
      if (
        admission?.schemaVersion !== 1 ||
        admission.outcome !== "admitted" ||
        typeof admission.expiresAt !== "string"
      )
        throw new Error(failure);
      deadline = Math.min(deadline, Date.parse(admission.expiresAt));
      current();
      patchAdmitted = true;
      const patched = await provider.configureMailbox(
        { email: mailboxEmail, firstName, lastName },
        context(),
      );
      current();
      if (patched.outcome !== "accepted" || !(await matches()))
        throw new Error(failure);
    }
    const result = await rpc(
      "select private.finish_sending_mailbox_identity_alignment($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::bigint,$7::jsonb) as result",
      [
        ...fencedArgs,
        JSON.stringify({ email: mailboxEmail, firstName, lastName }),
      ],
    );
    if (
      result?.schemaVersion !== 1 ||
      !["confirmed", "replayed"].includes(String(result.outcome)) ||
      result.alignmentId !== prepared.alignmentId ||
      result.grantId !== request.request.grantId ||
      result.sendingInboxId !== prepared.sendingInboxId
    )
      throw new Error(failure);
    return receipt(result.outcome as "confirmed" | "replayed");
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
    if (!apiKey) throw new Error(failure);
    const config = {
      ...loadScopedSendingAuthorityRuntimeConfig("local"),
      apiKey,
    };
    const result = await executeSendingMailboxIdentityAlignment(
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
