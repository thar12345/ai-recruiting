import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Client } from "pg";

import {
  loadSendingReleaseAuthorityRuntimeConfig,
  sendingReleaseAuthorityClientConfig,
  type SendingReleaseAuthorityConfig,
} from "./sending-release-authority.js";

type Identity = Readonly<{
  actorMemberId: string;
  actorAuthUserId: string;
  companyId: string;
}>;
export type CompanyBrainRegenerationRequest = Identity &
  (
    | Readonly<{ operation: "inspect" }>
    | Readonly<{
        operation: "regenerate";
        expectedCurrentVersionId: string;
        expectedLockVersion: number;
        idempotencyKey: string;
        correlationId: string;
        confirmReplaceAllSections: true;
      }>
  );
const uuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
    value,
  );
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const exactKeys = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));

export function parseCompanyBrainRegenerationRequest(
  value: unknown,
): CompanyBrainRegenerationRequest | null {
  if (
    !record(value) ||
    !uuid(value.actorMemberId) ||
    !uuid(value.actorAuthUserId) ||
    !uuid(value.companyId)
  )
    return null;
  const identity = {
    actorMemberId: value.actorMemberId,
    actorAuthUserId: value.actorAuthUserId,
    companyId: value.companyId,
  };
  const baseKeys = [
    "operation",
    "actorMemberId",
    "actorAuthUserId",
    "companyId",
  ];
  if (value.operation === "inspect" && exactKeys(value, baseKeys))
    return { operation: "inspect", ...identity };
  if (
    value.operation !== "regenerate" ||
    !exactKeys(value, [
      ...baseKeys,
      "expectedCurrentVersionId",
      "expectedLockVersion",
      "idempotencyKey",
      "correlationId",
      "confirmReplaceAllSections",
    ]) ||
    !uuid(value.expectedCurrentVersionId) ||
    !uuid(value.idempotencyKey) ||
    !uuid(value.correlationId) ||
    typeof value.expectedLockVersion !== "number" ||
    !Number.isSafeInteger(value.expectedLockVersion) ||
    value.expectedLockVersion < 0 ||
    value.confirmReplaceAllSections !== true
  )
    return null;
  return {
    operation: "regenerate",
    ...identity,
    expectedCurrentVersionId: value.expectedCurrentVersionId,
    expectedLockVersion: value.expectedLockVersion,
    idempotencyKey: value.idempotencyKey,
    correlationId: value.correlationId,
    confirmReplaceAllSections: true,
  };
}

type Outcome =
  | "inspected"
  | "created"
  | "replayed"
  | "actor_forbidden"
  | "invalid_request"
  | "not_found"
  | "idempotency_conflict"
  | "conflict"
  | "active_job_exists"
  | "configuration_unavailable";
const outcomes = new Set<string>([
  "inspected",
  "created",
  "replayed",
  "actor_forbidden",
  "invalid_request",
  "not_found",
  "idempotency_conflict",
  "conflict",
  "active_job_exists",
  "configuration_unavailable",
]);
function isOutcome(value: unknown): value is Outcome {
  return typeof value === "string" && outcomes.has(value);
}
const nullableUuid = (value: unknown): value is string | null =>
  value === null || uuid(value);
function parseResult(value: unknown) {
  if (
    !record(value) ||
    !exactKeys(value, [
      "outcome",
      "companyBrainId",
      "currentVersionId",
      "lockVersion",
      "jobId",
      "outboxEventId",
      "replayed",
    ]) ||
    !isOutcome(value.outcome) ||
    !nullableUuid(value.companyBrainId) ||
    !nullableUuid(value.currentVersionId) ||
    !nullableUuid(value.jobId) ||
    !nullableUuid(value.outboxEventId) ||
    typeof value.replayed !== "boolean" ||
    (value.lockVersion !== null &&
      (typeof value.lockVersion !== "string" ||
        !/^(0|[1-9]\d*)$/u.test(value.lockVersion)))
  ) {
    throw new Error("Invalid regeneration receipt.");
  }
  return {
    outcome: value.outcome,
    companyBrainId: value.companyBrainId,
    currentVersionId: value.currentVersionId,
    lockVersion: value.lockVersion,
    jobId: value.jobId,
    outboxEventId: value.outboxEventId,
    replayed: value.replayed,
  };
}

interface DatabaseClient {
  connect(): Promise<unknown>;
  end(): Promise<void>;
  query(
    statement: string,
    parameters?: readonly unknown[],
  ): Promise<{ rows: readonly unknown[] }>;
}

/** Returns identifiers only; the request never reads Brain prose or provider output. */
export async function executeCompanyBrainRegeneration(
  client: DatabaseClient,
  input: CompanyBrainRegenerationRequest,
) {
  const request = parseCompanyBrainRegenerationRequest(input);
  if (request === null) throw new Error("Invalid regeneration request.");
  let transactionStarted = false;
  try {
    await client.connect();
    await client.query(
      request.operation === "inspect" ? "begin read only" : "begin",
    );
    transactionStarted = true;
    await client.query("set local statement_timeout = '10s'");
    await client.query("set local lock_timeout = '2s'");
    await client.query("set local role provena_release_operator");
    const rows = await client.query(
      `select outcome, company_brain_id::text as "companyBrainId",
         current_version_id::text as "currentVersionId", lock_version::text as "lockVersion",
         job_id::text as "jobId", outbox_event_id::text as "outboxEventId", replayed
       from private.prepare_company_brain_regeneration($1::uuid, $2::uuid, $3::uuid,
         $4::uuid, $5::bigint, $6::uuid, $7::uuid, $8::boolean)`,
      [
        request.actorMemberId,
        request.actorAuthUserId,
        request.companyId,
        request.operation === "regenerate"
          ? request.expectedCurrentVersionId
          : null,
        request.operation === "regenerate" ? request.expectedLockVersion : null,
        request.operation === "regenerate" ? request.idempotencyKey : null,
        request.operation === "regenerate" ? request.correlationId : null,
        request.operation === "regenerate",
      ],
    );
    if (rows.rows.length !== 1)
      throw new Error("Invalid regeneration receipt.");
    const result = parseResult(rows.rows[0]);
    const successful = ["inspected", "created", "replayed"].includes(
      result.outcome,
    );
    if (
      successful &&
      (result.companyBrainId === null ||
        result.currentVersionId === null ||
        result.lockVersion === null ||
        !Number.isSafeInteger(Number(result.lockVersion)))
    )
      throw new Error("Invalid regeneration receipt.");
    if (
      (result.outcome === "inspected" && request.operation !== "inspect") ||
      (["created", "replayed"].includes(result.outcome) &&
        (request.operation !== "regenerate" ||
          result.jobId === null ||
          result.outboxEventId === null)) ||
      result.replayed !== (result.outcome === "replayed")
    )
      throw new Error("Invalid regeneration receipt.");
    if (
      request.operation === "regenerate" &&
      successful &&
      (result.currentVersionId !== request.expectedCurrentVersionId ||
        result.lockVersion !== String(request.expectedLockVersion))
    )
      throw new Error("Invalid regeneration receipt.");
    await client.query(request.operation === "inspect" ? "rollback" : "commit");
    transactionStarted = false;
    return result;
  } finally {
    try {
      if (transactionStarted) await client.query("rollback");
    } finally {
      await client.end();
    }
  }
}

interface Dependencies {
  loadConfig: typeof loadSendingReleaseAuthorityRuntimeConfig;
  execute: (
    config: SendingReleaseAuthorityConfig,
    request: CompanyBrainRegenerationRequest,
  ) => ReturnType<typeof executeCompanyBrainRegeneration>;
  readRequest: (path: string) => string;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

export async function runCompanyBrainRegenerationCli(
  args: readonly string[],
  dependencies: Dependencies,
): Promise<number> {
  const [environment, requestPath] = args;
  if (
    args.length !== 2 ||
    (environment !== "local" &&
      environment !== "staging" &&
      environment !== "production") ||
    !requestPath
  ) {
    dependencies.stderr(
      "Usage: company-brain-regeneration <local|staging|production> <request.json>",
    );
    return 2;
  }
  try {
    const text = dependencies.readRequest(requestPath);
    if (text.length > 4_096) throw new Error("Request exceeds bound.");
    const request = parseCompanyBrainRegenerationRequest(JSON.parse(text));
    if (request === null) throw new Error("Invalid regeneration request.");
    const result = await dependencies.execute(
      dependencies.loadConfig(environment),
      request,
    );
    dependencies.stdout(JSON.stringify(result));
    return ["inspected", "created", "replayed"].includes(result.outcome)
      ? 0
      : 1;
  } catch {
    dependencies.stderr("Company Brain regeneration operation failed.");
    return 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void runCompanyBrainRegenerationCli(process.argv.slice(2), {
    loadConfig: loadSendingReleaseAuthorityRuntimeConfig,
    execute: (config, request) =>
      executeCompanyBrainRegeneration(
        new Client({
          ...sendingReleaseAuthorityClientConfig(config.directUrl),
          application_name: "provena_company_brain_regeneration",
        }),
        request,
      ),
    readRequest: (path) => readFileSync(path, "utf8"),
    stdout: (text) => process.stdout.write(`${text}\n`),
    stderr: (text) => process.stderr.write(`${text}\n`),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
