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
}>;
export type MarketHeadcountBackfillRequest = Identity &
  (
    | Readonly<{ operation: "inspect" }>
    | Readonly<{
        operation: "confirm";
        expectedCompanyCount: number;
        creditCeiling: number;
        idempotencyKey: string;
        correlationId: string;
      }>
  );

const maximumCompanyCount = 10_000;
const maximumCreditCeiling = 20_000;
const maximumUncertainIds = 100;
const requestBoundCharacters = 4_096;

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
const integerBetween = (
  value: unknown,
  minimum: number,
  maximum: number,
): value is number =>
  typeof value === "number" &&
  Number.isSafeInteger(value) &&
  value >= minimum &&
  value <= maximum;

export function parseMarketHeadcountBackfillRequest(
  value: unknown,
): MarketHeadcountBackfillRequest | null {
  if (
    !record(value) ||
    !uuid(value.actorMemberId) ||
    !uuid(value.actorAuthUserId)
  )
    return null;
  const identity = {
    actorMemberId: value.actorMemberId,
    actorAuthUserId: value.actorAuthUserId,
  };
  const baseKeys = ["operation", "actorMemberId", "actorAuthUserId"];
  if (value.operation === "inspect" && exactKeys(value, baseKeys))
    return { operation: "inspect", ...identity };
  if (
    value.operation !== "confirm" ||
    !exactKeys(value, [
      ...baseKeys,
      "expectedCompanyCount",
      "creditCeiling",
      "idempotencyKey",
      "correlationId",
    ]) ||
    !integerBetween(value.expectedCompanyCount, 1, maximumCompanyCount) ||
    !integerBetween(value.creditCeiling, 1, maximumCreditCeiling) ||
    !uuid(value.idempotencyKey) ||
    !uuid(value.correlationId)
  )
    return null;
  return {
    operation: "confirm",
    ...identity,
    expectedCompanyCount: value.expectedCompanyCount,
    creditCeiling: value.creditCeiling,
    idempotencyKey: value.idempotencyKey,
    correlationId: value.correlationId,
  };
}

const successfulOutcomes = ["inspected", "created", "replayed"] as const;
const refusalOutcomes = [
  "actor_forbidden",
  "invalid_request",
  "idempotency_conflict",
  "count_mismatch",
  "nothing_to_backfill",
  "active_request_exists",
] as const;
const countedRefusalOutcomes = [
  "count_mismatch",
  "nothing_to_backfill",
  "active_request_exists",
] as const;
type Outcome =
  (typeof successfulOutcomes)[number] | (typeof refusalOutcomes)[number];
const outcomes = new Set<string>([...successfulOutcomes, ...refusalOutcomes]);
const isOutcome = (value: unknown): value is Outcome =>
  typeof value === "string" && outcomes.has(value);
const nullableUuid = (value: unknown): value is string | null =>
  value === null || uuid(value);
const nullableCount = (value: unknown): value is number | null =>
  value === null || integerBetween(value, 0, Number.MAX_SAFE_INTEGER);
const nullableWholeNumberText = (value: unknown): value is string | null =>
  value === null ||
  (typeof value === "string" &&
    /^(0|[1-9]\d*)$/u.test(value) &&
    Number.isSafeInteger(Number(value)));

export type MarketHeadcountBackfillReceipt = Readonly<{
  outcome: Outcome;
  companyCount: number | null;
  projectedCredits: string | null;
  projectedMicroUsd: string | null;
  companiesPerDay: number | null;
  projectedDays: number | null;
  uncertainCount: number | null;
  uncertainCompanyIds: readonly string[] | null;
  requestId: string | null;
  jobId: string | null;
  outboxEventId: string | null;
  replayed: boolean;
}>;

const receiptKeys = [
  "outcome",
  "companyCount",
  "projectedCredits",
  "projectedMicroUsd",
  "companiesPerDay",
  "projectedDays",
  "uncertainCount",
  "uncertainCompanyIds",
  "requestId",
  "jobId",
  "outboxEventId",
  "replayed",
];

function parseReceipt(value: unknown): MarketHeadcountBackfillReceipt {
  if (
    !record(value) ||
    !exactKeys(value, receiptKeys) ||
    !isOutcome(value.outcome) ||
    !nullableCount(value.companyCount) ||
    !nullableWholeNumberText(value.projectedCredits) ||
    !nullableWholeNumberText(value.projectedMicroUsd) ||
    !nullableCount(value.companiesPerDay) ||
    !nullableCount(value.projectedDays) ||
    !nullableCount(value.uncertainCount) ||
    !(
      value.uncertainCompanyIds === null ||
      (Array.isArray(value.uncertainCompanyIds) &&
        value.uncertainCompanyIds.length <= maximumUncertainIds &&
        value.uncertainCompanyIds.every(uuid))
    ) ||
    !nullableUuid(value.requestId) ||
    !nullableUuid(value.jobId) ||
    !nullableUuid(value.outboxEventId) ||
    typeof value.replayed !== "boolean"
  )
    throw new Error("Invalid headcount backfill receipt.");
  return {
    outcome: value.outcome,
    companyCount: value.companyCount,
    projectedCredits: value.projectedCredits,
    projectedMicroUsd: value.projectedMicroUsd,
    companiesPerDay: value.companiesPerDay,
    projectedDays: value.projectedDays,
    uncertainCount: value.uncertainCount,
    uncertainCompanyIds: value.uncertainCompanyIds,
    requestId: value.requestId,
    jobId: value.jobId,
    outboxEventId: value.outboxEventId,
    replayed: value.replayed,
  };
}

const allNull = (values: readonly unknown[]) =>
  values.every((value) => value === null);
const allPresent = (values: readonly unknown[]) =>
  values.every((value) => value !== null);

/**
 * Each outcome has one shape. A receipt the door could not have written is
 * refused before anything is committed or printed.
 */
function checkReceipt(
  request: MarketHeadcountBackfillRequest,
  result: MarketHeadcountBackfillReceipt,
) {
  const projection = [
    result.projectedCredits,
    result.projectedMicroUsd,
    result.companiesPerDay,
  ];
  const noRequest = [result.requestId, result.jobId, result.outboxEventId];
  const noUncertain = [result.uncertainCount, result.uncertainCompanyIds];
  const invalid = () => new Error("Invalid headcount backfill receipt.");
  if (result.replayed !== (result.outcome === "replayed")) throw invalid();
  if (request.operation === "inspect") {
    if (result.outcome === "actor_forbidden") {
      if (
        result.companyCount !== null ||
        result.projectedDays !== null ||
        !allNull([...projection, ...noRequest, ...noUncertain])
      )
        throw invalid();
      return;
    }
    if (
      result.outcome !== "inspected" ||
      result.companyCount === null ||
      result.uncertainCount === null ||
      result.uncertainCompanyIds === null ||
      !allPresent(projection) ||
      !allNull(noRequest) ||
      result.uncertainCompanyIds.length !==
        Math.min(result.uncertainCount, maximumUncertainIds) ||
      new Set(result.uncertainCompanyIds).size !==
        result.uncertainCompanyIds.length
    )
      throw invalid();
    return;
  }
  if (result.outcome === "inspected") throw invalid();
  if (result.outcome === "created") {
    if (
      result.companyCount !== request.expectedCompanyCount ||
      !allPresent([...projection, ...noRequest]) ||
      !allNull(noUncertain)
    )
      throw invalid();
    return;
  }
  if (result.outcome === "replayed") {
    if (
      result.companyCount !== request.expectedCompanyCount ||
      !allPresent(noRequest) ||
      !allNull([...projection, result.projectedDays, ...noUncertain])
    )
      throw invalid();
    return;
  }
  if ((countedRefusalOutcomes as readonly string[]).includes(result.outcome)) {
    if (
      result.companyCount === null ||
      !allPresent(projection) ||
      !allNull([...noRequest, ...noUncertain])
    )
      throw invalid();
    return;
  }
  if (
    result.companyCount !== null ||
    result.projectedDays !== null ||
    !allNull([...projection, ...noRequest, ...noUncertain])
  )
    throw invalid();
}

interface DatabaseClient {
  connect(): Promise<unknown>;
  end(): Promise<void>;
  query(
    statement: string,
    parameters?: readonly unknown[],
  ): Promise<{ rows: readonly unknown[] }>;
}

/**
 * Returns identifiers, codes and counts only. The door reads company names and
 * domains for its own count and never returns them.
 */
export async function executeMarketHeadcountBackfill(
  client: DatabaseClient,
  input: MarketHeadcountBackfillRequest,
) {
  const request = parseMarketHeadcountBackfillRequest(input);
  if (request === null) throw new Error("Invalid headcount backfill request.");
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
      `select outcome, company_count as "companyCount",
         projected_credits::text as "projectedCredits",
         projected_micro_usd::text as "projectedMicroUsd",
         companies_per_day as "companiesPerDay", projected_days as "projectedDays",
         uncertain_count as "uncertainCount",
         uncertain_company_ids::text[] as "uncertainCompanyIds",
         request_id::text as "requestId", job_id::text as "jobId",
         outbox_event_id::text as "outboxEventId", replayed
       from private.prepare_market_headcount_backfill($1::uuid, $2::uuid, $3::integer,
         $4::integer, $5::uuid, $6::uuid, $7::boolean)`,
      [
        request.actorMemberId,
        request.actorAuthUserId,
        request.operation === "confirm" ? request.expectedCompanyCount : null,
        request.operation === "confirm" ? request.creditCeiling : null,
        request.operation === "confirm" ? request.idempotencyKey : null,
        request.operation === "confirm" ? request.correlationId : null,
        request.operation === "confirm",
      ],
    );
    if (rows.rows.length !== 1)
      throw new Error("Invalid headcount backfill receipt.");
    const result = parseReceipt(rows.rows[0]);
    checkReceipt(request, result);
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
    request: MarketHeadcountBackfillRequest,
  ) => ReturnType<typeof executeMarketHeadcountBackfill>;
  readRequest: (path: string) => string;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

export async function runMarketHeadcountBackfillCli(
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
      "Usage: market-headcount-backfill <local|staging|production> <request.json>",
    );
    return 2;
  }
  try {
    const text = dependencies.readRequest(requestPath);
    if (text.length > requestBoundCharacters)
      throw new Error("Request exceeds bound.");
    const request = parseMarketHeadcountBackfillRequest(JSON.parse(text));
    if (request === null)
      throw new Error("Invalid headcount backfill request.");
    const result = await dependencies.execute(
      dependencies.loadConfig(environment),
      request,
    );
    dependencies.stdout(JSON.stringify(result));
    return (successfulOutcomes as readonly string[]).includes(result.outcome)
      ? 0
      : 1;
  } catch {
    dependencies.stderr("Market headcount backfill operation failed.");
    return 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void runMarketHeadcountBackfillCli(process.argv.slice(2), {
    loadConfig: loadSendingReleaseAuthorityRuntimeConfig,
    execute: (config, request) =>
      executeMarketHeadcountBackfill(
        new Client({
          ...sendingReleaseAuthorityClientConfig(config.directUrl),
          application_name: "provena_market_headcount_backfill",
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
