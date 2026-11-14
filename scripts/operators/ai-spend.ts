import { pathToFileURL } from "node:url";
import { Client } from "pg";

import {
  loadSendingReleaseAuthorityRuntimeConfig,
  sendingReleaseAuthorityClientConfig,
  type SendingReleaseAuthorityConfig,
} from "./sending-release-authority.js";

/**
 * Reads AI spend per UTC day, Member, capability and model through
 * `private.read_ai_spend_by_member_day`, a read-only door only the release
 * operator role may execute. The output is ids, names and amounts: no prompt,
 * output or profile. Running it against hosted data needs the explicit approval
 * the repository's operating rules require.
 */

const maximumDays = 93;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/u;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const countPattern = /^(0|[1-9]\d*)$/u;

export type AiSpendRequest = Readonly<{
  from: string;
  through: string;
}>;

export type AiSpendRow = Readonly<{
  calculatedMicroUsd: number;
  calculatedRuns: number;
  capability: string;
  day: string;
  memberId: string | null;
  model: string;
  unknownRuns: number;
  unpricedRuns: number;
  unrecordedRuns: number;
}>;

export type AiSpendReport = Readonly<{
  from: string;
  rows: readonly AiSpendRow[];
  through: string;
}>;

function dayNumber(value: string): number | null {
  if (!dayPattern.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
    ? null
    : parsed.getTime() / 86_400_000;
}

/** A real, ordered range of at most 93 days, or null. */
export function parseAiSpendRequest(value: {
  from: string;
  through: string;
}): AiSpendRequest | null {
  const from = dayNumber(value.from);
  const through = dayNumber(value.through);
  if (from === null || through === null) return null;
  if (through < from || through - from + 1 > maximumDays) return null;
  return { from: value.from, through: value.through };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(value: unknown): number {
  if (typeof value !== "string" || !countPattern.test(value))
    throw new Error("Invalid AI spend row.");
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new Error("Invalid AI spend row.");
  return parsed;
}

const rowKeys = [
  "calculatedMicroUsd",
  "calculatedRuns",
  "capability",
  "day",
  "memberId",
  "model",
  "unknownRuns",
  "unpricedRuns",
  "unrecordedRuns",
];

function parseRow(value: unknown): AiSpendRow {
  if (
    !record(value) ||
    Object.keys(value).length !== rowKeys.length ||
    !rowKeys.every((key) => Object.hasOwn(value, key)) ||
    typeof value.day !== "string" ||
    dayNumber(value.day) === null ||
    (value.memberId !== null &&
      (typeof value.memberId !== "string" ||
        !uuidPattern.test(value.memberId))) ||
    typeof value.capability !== "string" ||
    value.capability === "" ||
    typeof value.model !== "string" ||
    value.model === ""
  )
    throw new Error("Invalid AI spend row.");
  return {
    calculatedMicroUsd: count(value.calculatedMicroUsd),
    calculatedRuns: count(value.calculatedRuns),
    capability: value.capability,
    day: value.day,
    memberId: value.memberId,
    model: value.model,
    unknownRuns: count(value.unknownRuns),
    unpricedRuns: count(value.unpricedRuns),
    unrecordedRuns: count(value.unrecordedRuns),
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

/** One read-only transaction as the release operator; nothing is written. */
export async function readAiSpend(
  client: DatabaseClient,
  input: AiSpendRequest,
): Promise<AiSpendReport> {
  const request = parseAiSpendRequest(input);
  if (request === null) throw new Error("Invalid AI spend request.");
  let transactionStarted = false;
  try {
    await client.connect();
    await client.query("begin read only");
    transactionStarted = true;
    await client.query("set local statement_timeout = '30s'");
    await client.query("set local lock_timeout = '2s'");
    await client.query("set local role provena_release_operator");
    const result = await client.query(
      `select usage_day::text as "day", member_id::text as "memberId",
         capability, model,
         calculated_micro_usd::text as "calculatedMicroUsd",
         calculated_runs::text as "calculatedRuns",
         unpriced_runs::text as "unpricedRuns",
         unknown_runs::text as "unknownRuns",
         unrecorded_runs::text as "unrecordedRuns"
       from private.read_ai_spend_by_member_day($1::date, $2::date)`,
      [request.from, request.through],
    );
    const rows = result.rows.map(parseRow);
    await client.query("rollback");
    transactionStarted = false;
    return { from: request.from, rows, through: request.through };
  } finally {
    try {
      if (transactionStarted) await client.query("rollback");
    } finally {
      await client.end();
    }
  }
}

interface Dependencies {
  execute: (
    config: SendingReleaseAuthorityConfig,
    request: AiSpendRequest,
  ) => Promise<AiSpendReport>;
  loadConfig: typeof loadSendingReleaseAuthorityRuntimeConfig;
  stderr: (text: string) => void;
  stdout: (text: string) => void;
}

const usage =
  "Usage: ai-spend <local|staging|production> --from YYYY-MM-DD --through YYYY-MM-DD (at most 93 days)";

export async function runAiSpendCli(
  args: readonly string[],
  dependencies: Dependencies,
): Promise<number> {
  const [environment, fromFlag, from, throughFlag, through] = args;
  if (
    args.length !== 5 ||
    (environment !== "local" &&
      environment !== "staging" &&
      environment !== "production") ||
    fromFlag !== "--from" ||
    throughFlag !== "--through" ||
    from === undefined ||
    through === undefined ||
    parseAiSpendRequest({ from, through }) === null
  ) {
    dependencies.stderr(usage);
    return 2;
  }
  try {
    const report = await dependencies.execute(
      dependencies.loadConfig(environment),
      { from, through },
    );
    dependencies.stdout(JSON.stringify(report));
    return 0;
  } catch {
    dependencies.stderr("AI spend read failed.");
    return 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void runAiSpendCli(process.argv.slice(2), {
    execute: (config, request) =>
      readAiSpend(
        new Client({
          ...sendingReleaseAuthorityClientConfig(config.directUrl),
          application_name: "provena_ai_spend",
        }),
        request,
      ),
    loadConfig: loadSendingReleaseAuthorityRuntimeConfig,
    stderr: (text) => process.stderr.write(`${text}\n`),
    stdout: (text) => process.stdout.write(`${text}\n`),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
