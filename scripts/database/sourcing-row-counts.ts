import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { Client, type ClientConfig } from "pg";

import { verifiedPostgresConnection } from "@provena/database/transport-security";

import {
  loadMemberBootstrapConfig,
  readEnvironment,
  type MemberBootstrapConfig,
  type MemberBootstrapEnvironment,
} from "../members/bootstrap.js";

const failureMessage = "Sourcing row counts failed.";
const usageMessage =
  "Usage: pnpm db:sourcing-counts --environment <local|staging|production> [--write <file>] [--compare <file>]";
const tableNamePattern = /^[a-z][a-z_]*$/u;

/**
 * Tables the old Sourcing tab and the chat wrote or read. A rollout step or the
 * removal of the old tab must never leave one with fewer rows.
 */
export const strictTables = Object.freeze([
  "agent_conversations",
  "agent_job_watches",
  "agent_messages",
  "agent_proposed_actions",
  "agent_sourcing_briefs",
  "agent_tool_calls",
  "agent_turns",
  "audit_events",
  "candidacies",
  "candidate_evaluations",
  "candidate_state_events",
  "criterion_evaluations",
  "criterion_verdict_corrections",
  "import_rows",
  "imports",
  "message_drafts",
  "messages",
  "people",
  "person_profile_snapshots",
  "replies",
  "review_actions",
  "review_bulk_operations",
  "sourcing_chat_turns",
  "sourcing_label_samples",
  "sourcing_run_pages",
  "sourcing_run_results",
  "sourcing_runs",
  "sourcing_sample_labels",
  "sourcing_strategy_analysis_suggestions",
  "strategies",
  "strategy_approvals",
  "strategy_criteria",
  "strategy_versions",
  "training_dataset_releases",
]);

/**
 * Printed but never compared, because each can shrink on purpose: triage
 * re-links a reply and deletes its conversation, a withdrawal deletes a pilot
 * row, and the other two are dropped lanes and run bookkeeping.
 */
export const reportedTables = Object.freeze([
  "ai_runs",
  "chat_pilot_members",
  "chat_rollout_policy",
  "conversations",
  "feedback_events",
]);

const allTables = Object.freeze([...strictTables, ...reportedTables]);

export type RowCounts = Readonly<Record<string, number>>;

export interface SourcingRowCountsArguments {
  readonly compare: string | undefined;
  readonly environment: MemberBootstrapEnvironment;
  readonly write: string | undefined;
}

export interface RowCountDrop {
  readonly after: number;
  readonly before: number;
  readonly table: string;
}

interface RowCountsDatabaseClient {
  readonly connect: () => Promise<void>;
  readonly end: () => Promise<void>;
  readonly query: (
    statement: string,
  ) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
}

interface RowCountsDependencies {
  readonly loadConfig: (
    environment: MemberBootstrapEnvironment,
  ) => MemberBootstrapConfig;
  readonly readCounts: (
    config: MemberBootstrapConfig,
  ) => Promise<Readonly<Record<string, number>>>;
  readonly readFile: (path: string) => Promise<string>;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
  readonly writeFile: (path: string, content: string) => Promise<void>;
}

export function parseSourcingRowCountsArguments(
  arguments_: readonly string[],
): SourcingRowCountsArguments | undefined {
  const normalized = arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
  const values = new Map<string, string>();
  for (let index = 0; index < normalized.length; index += 2) {
    const name = normalized[index];
    const value = normalized[index + 1];
    if (
      (name !== "--environment" &&
        name !== "--write" &&
        name !== "--compare") ||
      value === undefined ||
      value === "" ||
      value.startsWith("--") ||
      values.has(name)
    )
      return undefined;
    values.set(name, value);
  }
  const environment = values.get("--environment");
  if (
    environment !== "local" &&
    environment !== "staging" &&
    environment !== "production"
  )
    return undefined;
  return {
    compare: values.get("--compare"),
    environment,
    write: values.get("--write"),
  };
}

export function sourcingRowCountsClientConfig(
  connectionString: string,
): Readonly<ClientConfig> {
  return Object.freeze({
    application_name: "provena_sourcing_row_counts",
    ...verifiedPostgresConnection(connectionString),
    connectionTimeoutMillis: 10_000,
    query_timeout: 120_000,
  });
}

/** Counts every listed table in one read-only transaction as the table owner. */
export async function readSourcingRowCounts(
  config: MemberBootstrapConfig,
  createClient: (connectionString: string) => RowCountsDatabaseClient = (
    connectionString,
  ) => {
    const client = new Client(sourcingRowCountsClientConfig(connectionString));
    return {
      connect: async () => {
        await client.connect();
      },
      end: async () => {
        await client.end();
      },
      query: async (statement) => {
        const result = await client.query<Record<string, unknown>>(statement);
        return { rows: result.rows };
      },
    };
  },
): Promise<RowCounts> {
  if (!allTables.every((table) => tableNamePattern.test(table)))
    throw new Error(failureMessage);
  const statement = allTables
    .map(
      (table) =>
        `select '${table}'::text as table_name, pg_catalog.count(*)::text as row_count from app.${table}`,
    )
    .join("\nunion all\n");
  const client = createClient(config.directUrl);
  let connected = false;
  let transactionStarted = false;
  try {
    await client.connect();
    connected = true;
    await client.query("begin read only");
    transactionStarted = true;
    await client.query("set local role provena_migrator");
    await client.query("set local search_path = ''");
    await client.query("set local lock_timeout = '2s'");
    await client.query("set local statement_timeout = '110s'");
    const result = await client.query(statement);
    await client.query("rollback");
    transactionStarted = false;
    const counts: Record<string, number> = {};
    for (const row of result.rows) {
      const table = row.table_name;
      const total = row.row_count;
      if (
        typeof table !== "string" ||
        !allTables.includes(table) ||
        table in counts ||
        typeof total !== "string" ||
        !/^(0|[1-9][0-9]*)$/u.test(total) ||
        !Number.isSafeInteger(Number(total))
      )
        throw new Error(failureMessage);
      counts[table] = Number(total);
    }
    if (Object.keys(counts).length !== allTables.length)
      throw new Error(failureMessage);
    return Object.freeze(counts);
  } catch (error) {
    if (transactionStarted) await client.query("rollback");
    throw error;
  } finally {
    if (connected) await client.end();
  }
}

export function serializeRowCounts(
  environment: MemberBootstrapEnvironment,
  counts: RowCounts,
): string {
  return `${JSON.stringify({ counts, environment, formatVersion: 1 }, null, 2)}\n`;
}

export function parseRowCountsFile(
  content: string,
  environment: MemberBootstrapEnvironment,
): RowCounts {
  const parsed: unknown = JSON.parse(content);
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    Array.isArray(parsed) ||
    Object.keys(parsed).sort().join(",") !== "counts,environment,formatVersion"
  )
    throw new Error(failureMessage);
  const file = parsed as Record<string, unknown>;
  const counts = file.counts;
  if (
    file.formatVersion !== 1 ||
    file.environment !== environment ||
    typeof counts !== "object" ||
    counts === null ||
    Array.isArray(counts)
  )
    throw new Error(failureMessage);
  const entries = counts as Record<string, unknown>;
  const result: Record<string, number> = {};
  for (const table of strictTables) {
    const total = entries[table];
    if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 0)
      throw new Error(failureMessage);
    result[table] = total;
  }
  return Object.freeze(result);
}

/** Every strict table whose count fell between the two reads. */
export function findRowCountDrops(
  before: RowCounts,
  after: RowCounts,
): readonly RowCountDrop[] {
  return strictTables.flatMap((table) => {
    const earlier = before[table];
    const later = after[table];
    if (earlier === undefined || later === undefined)
      throw new Error(failureMessage);
    return later < earlier ? [{ after: later, before: earlier, table }] : [];
  });
}

export async function runSourcingRowCountsCli(
  arguments_: readonly string[],
  dependencies: RowCountsDependencies,
): Promise<number> {
  const parsed = parseSourcingRowCountsArguments(arguments_);
  if (parsed === undefined) {
    dependencies.stderr(usageMessage);
    return 2;
  }
  try {
    const config = dependencies.loadConfig(parsed.environment);
    const before =
      parsed.compare === undefined
        ? undefined
        : parseRowCountsFile(
            await dependencies.readFile(parsed.compare),
            parsed.environment,
          );
    const counts = await dependencies.readCounts(config);
    for (const table of allTables)
      dependencies.stdout(`table=${table} rows=${counts[table]}`);
    if (parsed.write !== undefined)
      await dependencies.writeFile(
        parsed.write,
        serializeRowCounts(parsed.environment, counts),
      );
    if (before === undefined) return 0;
    const drops = findRowCountDrops(before, counts);
    for (const drop of drops)
      dependencies.stderr(
        `drop table=${drop.table} before=${drop.before} after=${drop.after}`,
      );
    if (drops.length > 0) return 1;
    dependencies.stdout(
      `No strict table has fewer rows (${strictTables.length} compared).`,
    );
    return 0;
  } catch {
    dependencies.stderr(failureMessage);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runSourcingRowCountsCli(process.argv.slice(2), {
    loadConfig: (environment) =>
      loadMemberBootstrapConfig(environment, readEnvironment()),
    readCounts: readSourcingRowCounts,
    readFile: (path) => readFile(path, "utf8"),
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
    writeFile: (path, content) => writeFile(path, content, { flag: "wx" }),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
