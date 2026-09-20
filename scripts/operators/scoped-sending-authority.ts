import { readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import {
  loadSendingReleaseAuthorityRuntimeConfig,
  sendingReleaseAuthorityClientConfig,
  type SendingReleaseAuthorityConfig,
  type SendingReleaseAuthorityEnvironment,
} from "./sending-release-authority.js";
import { loadScopedSendingStagingTargetRuntimeConfig } from "./scoped-sending-staging-target.js";

const failure = "Scoped sending authority operation failed.";
const uuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
    value,
  );
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const exact = (row: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(row).length === keys.length &&
  keys.every((key) => Object.hasOwn(row, key));
const instant = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;

export type ScopedSendingOperatorRequest = Readonly<{
  actorMemberId: string;
  actorAuthUserId: string;
  idempotencyKey: string;
  correlationId: string;
}> &
  (
    | Readonly<{
        operation: "approve";
        scope: Readonly<Record<string, unknown>>;
      }>
    | Readonly<{ operation: "revoke"; grantId: string; reason: string }>
  );

/** Local validation protects the command boundary; protected SQL is the authority
 * for current membership/copy/review/calendar and can refuse this frozen request. */
export function parseScopedSendingOperatorRequest(
  value: unknown,
): ScopedSendingOperatorRequest | null {
  const row = record(value);
  if (
    row === null ||
    ![
      row.actorMemberId,
      row.actorAuthUserId,
      row.idempotencyKey,
      row.correlationId,
    ].every(uuid)
  )
    return null;
  const base = [
    "operation",
    "actorMemberId",
    "actorAuthUserId",
    "idempotencyKey",
    "correlationId",
  ];
  if (row.operation === "revoke") {
    return exact(row, [...base, "grantId", "reason"]) &&
      uuid(row.grantId) &&
      typeof row.reason === "string" &&
      row.reason.trim().length > 0 &&
      row.reason.length <= 500
      ? (row as ScopedSendingOperatorRequest)
      : null;
  }
  const scope = record(row.scope);
  if (
    row.operation !== "approve" ||
    !exact(row, [...base, "scope"]) ||
    scope === null ||
    !exact(scope, [
      "campaignId",
      "sendingInboxId",
      "providerConnectionId",
      "sourceVersionId",
      "providerWorkspaceKey",
      "providerCredentialSha256",
      "payloadSha256",
      "memberIds",
      "members",
      "days",
      "validFrom",
      "validUntil",
    ]) ||
    ![
      scope.campaignId,
      scope.sendingInboxId,
      scope.providerConnectionId,
      scope.sourceVersionId,
    ].every(uuid) ||
    typeof scope.providerWorkspaceKey !== "string" ||
    scope.providerWorkspaceKey.trim() !== scope.providerWorkspaceKey ||
    scope.providerWorkspaceKey.length < 1 ||
    scope.providerWorkspaceKey.length > 200 ||
    typeof scope.providerCredentialSha256 !== "string" ||
    !/^sha256:[a-f0-9]{64}$/.test(scope.providerCredentialSha256) ||
    typeof scope.payloadSha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(scope.payloadSha256) ||
    !Array.isArray(scope.memberIds) ||
    scope.memberIds.length < 1 ||
    scope.memberIds.length > 3 ||
    !scope.memberIds.every(uuid) ||
    new Set(scope.memberIds).size !== scope.memberIds.length ||
    !instant(scope.validFrom) ||
    !instant(scope.validUntil) ||
    Date.parse(scope.validFrom) >= Date.parse(scope.validUntil) ||
    Date.parse(scope.validUntil) - Date.parse(scope.validFrom) >
      15 * 86_400_000 ||
    !Array.isArray(scope.days) ||
    scope.days.length < 3 ||
    scope.days.length > 15
  )
    return null;
  if (
    !Array.isArray(scope.members) ||
    scope.members.length !== scope.memberIds.length
  )
    return null;
  const members = new Set<string>();
  for (const raw of scope.members) {
    const member = record(raw);
    if (
      member === null ||
      !exact(member, [
        "campaignMembershipId",
        "contactMethodId",
        "contactValue",
      ]) ||
      !uuid(member.campaignMembershipId) ||
      !uuid(member.contactMethodId) ||
      !scope.memberIds.includes(member.campaignMembershipId) ||
      members.has(member.campaignMembershipId) ||
      typeof member.contactValue !== "string" ||
      member.contactValue.length > 254 ||
      member.contactValue !== member.contactValue.trim().toLowerCase() ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(member.contactValue)
    )
      return null;
    members.add(member.campaignMembershipId);
  }
  let previousClose = Date.parse(scope.validFrom);
  const days = new Set<string>();
  for (const raw of scope.days) {
    const day = record(raw);
    if (
      day === null ||
      !exact(day, [
        "policyDay",
        "opensAt",
        "closesAt",
        "dailyAllowanceCeiling",
      ]) ||
      typeof day.policyDay !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(day.policyDay) ||
      !Number.isFinite(Date.parse(`${day.policyDay}T00:00:00Z`)) ||
      new Date(`${day.policyDay}T00:00:00Z`).toISOString().slice(0, 10) !==
        day.policyDay ||
      days.has(day.policyDay) ||
      !instant(day.opensAt) ||
      !instant(day.closesAt) ||
      Date.parse(day.opensAt) < previousClose ||
      Date.parse(day.closesAt) <= Date.parse(day.opensAt) ||
      Date.parse(day.closesAt) > Date.parse(scope.validUntil) ||
      !Number.isInteger(day.dailyAllowanceCeiling) ||
      typeof day.dailyAllowanceCeiling !== "number" ||
      day.dailyAllowanceCeiling < 1 ||
      day.dailyAllowanceCeiling > 30
    )
      return null;
    days.add(day.policyDay);
    previousClose = Date.parse(day.closesAt);
  }
  return row as ScopedSendingOperatorRequest;
}

export type ScopedOperatorClient = Readonly<{
  connect(): Promise<void>;
  end(): Promise<void>;
  query(
    statement: string,
    values?: readonly unknown[],
  ): Promise<{ rows: readonly Record<string, unknown>[] }>;
}>;
export async function executeScopedSendingOperator(
  config: SendingReleaseAuthorityConfig,
  request: ScopedSendingOperatorRequest,
  createClient: (
    config: SendingReleaseAuthorityConfig,
  ) => ScopedOperatorClient = (value) => {
    const client = new Client(
      sendingReleaseAuthorityClientConfig(value.directUrl),
    );
    return {
      connect: async () => {
        await client.connect();
      },
      end: async () => {
        await client.end();
      },
      query: async (statement, values) =>
        client.query(statement, values === undefined ? undefined : [...values]),
    };
  },
): Promise<
  Readonly<{ outcome: string; grantId: string; providerCampaignId?: string }>
> {
  if (parseScopedSendingOperatorRequest(request) === null)
    throw new Error(failure);
  const client = createClient(config);
  let connected = false;
  let transaction = false;
  try {
    await client.connect();
    connected = true;
    await client.query("begin");
    transaction = true;
    await client.query("set local role provena_release_operator");
    await client.query("set local search_path = ''");
    await client.query("set local lock_timeout = '2s'");
    await client.query("set local statement_timeout = '10s'");
    const parameters =
      request.operation === "approve"
        ? [
            JSON.stringify(request.scope),
            request.actorMemberId,
            request.actorAuthUserId,
            request.idempotencyKey,
            request.correlationId,
          ]
        : [
            request.grantId,
            request.actorMemberId,
            request.actorAuthUserId,
            request.reason,
            request.idempotencyKey,
            request.correlationId,
          ];
    const result = await client.query(
      request.operation === "approve"
        ? "select private.approve_scoped_sending_grant($1::jsonb,$2::uuid,$3::uuid,$4::uuid,$5::uuid) as result"
        : "select private.revoke_scoped_sending_grant($1::uuid,$2::uuid,$3::uuid,$4::text,$5::uuid,$6::uuid) as result",
      parameters,
    );
    const value =
      result.rows.length === 1 ? record(result.rows[0]?.result) : null;
    if (
      value === null ||
      value.schemaVersion !== 1 ||
      !uuid(value.grantId) ||
      ![
        request.operation === "approve" ? "approved" : "revoked",
        "replayed",
      ].includes(String(value.outcome)) ||
      (request.operation === "approve" && !uuid(value.providerCampaignId)) ||
      (request.operation === "revoke" && value.grantId !== request.grantId)
    )
      throw new Error(failure);
    const safe = {
      outcome: String(value.outcome),
      grantId: value.grantId,
      ...(request.operation === "approve"
        ? { providerCampaignId: value.providerCampaignId as string }
        : {}),
    };
    await client.query("commit");
    transaction = false;
    return Object.freeze(safe);
  } catch {
    if (transaction) {
      try {
        await client.query("rollback");
      } catch {
        /* connection close rolls back */
      }
    }
    throw new Error(failure);
  } finally {
    if (connected) await client.end();
  }
}

export function loadScopedSendingAuthorityRuntimeConfig(
  environment: SendingReleaseAuthorityEnvironment,
  loaders = {
    staging: loadScopedSendingStagingTargetRuntimeConfig,
    general: loadSendingReleaseAuthorityRuntimeConfig,
  },
): SendingReleaseAuthorityConfig {
  return environment === "staging"
    ? loaders.staging()
    : loaders.general(environment);
}

export async function runScopedSendingAuthorityCli(
  args: readonly string[],
): Promise<number> {
  try {
    if (
      args.length !== 4 ||
      args[0] !== "--environment" ||
      args[2] !== "--request-file" ||
      !["local", "staging", "production"].includes(args[1] ?? "") ||
      !args[3]
    )
      throw new Error(failure);
    const file = statSync(args[3]);
    if (!file.isFile() || (file.mode & 0o077) !== 0 || file.size > 65_536)
      throw new Error(failure);
    const request = parseScopedSendingOperatorRequest(
      JSON.parse(readFileSync(args[3], "utf8")),
    );
    if (request === null) throw new Error(failure);
    const config = loadScopedSendingAuthorityRuntimeConfig(
      args[1] as SendingReleaseAuthorityEnvironment,
    );
    const result = await executeScopedSendingOperator(config, request);
    process.stdout.write(`${JSON.stringify(result)}\n`);
    if (request.operation === "approve")
      process.stdout.write(
        "Scope recorded; no sending authority until exact-version client review and Resume, and all runtime gates pass.\n",
      );
    return 0;
  } catch {
    process.stderr.write(`${failure}\n`);
    return 1;
  }
}
const invoked = process.argv[1];
if (invoked !== undefined && import.meta.url === pathToFileURL(invoked).href)
  void runScopedSendingAuthorityCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
