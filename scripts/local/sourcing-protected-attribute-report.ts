import { pathToFileURL } from "node:url";

import { Client, type QueryResult } from "pg";

import { localWorkerDatabaseUrl } from "./environment.js";

/**
 * PRO-354. A free, provider-free, read-only report of where the
 * protected-attribute checklist rules (`inferred_gender` and `estimated_age`)
 * are used: the checklist strategy versions that carry one at any group depth,
 * with the runs, results and terminal Approve and Reject decisions that ran on
 * them, rolled up by Company and by Role. Their evidence is audit-only and
 * never a model feature; this report is the inventory that policy needs.
 * Each version also names the search sources of its runs and the providers of
 * its snapshots (PRO-490), so Crust-era and Exa-era usage read separately.
 *
 * It calls `private.load_protected_attribute_rule_usage` as the local worker
 * login, the one runtime that door is granted to, and prints identifiers,
 * booleans, counts and timestamps only. Names are not printed; an operator
 * resolves a Role or Company id from `app.roles` and `app.companies`.
 *
 * Run after `pnpm local:setup`. An empty result is reported plainly: this
 * script never seeds work of its own.
 */

/** Every value of `app.run_source`: the two provider searches and the two
 * imports, which keep their runs and so must not break the audit. */
export type ProtectedAttributeRunSource =
  "candidate_csv" | "crust_search" | "exa_search" | "linkedin_url_import";
export type ProtectedAttributeSnapshotProvider = "crust" | "exa" | "import";

const runSources: ReadonlySet<string> = new Set([
  "candidate_csv",
  "crust_search",
  "exa_search",
  "linkedin_url_import",
]);
const snapshotProviders: ReadonlySet<string> = new Set([
  "crust",
  "exa",
  "import",
]);

export interface ProtectedAttributeUsageRow {
  readonly approveCount: number;
  readonly companyId: string;
  readonly completedRunCount: number;
  readonly decisionCount: number;
  readonly evidencedResultCount: number;
  readonly hasEstimatedAge: boolean;
  readonly hasInferredGender: boolean;
  readonly latestDecidedAt: string | null;
  readonly rejectCount: number;
  readonly resultCount: number;
  readonly roleId: string;
  readonly runCount: number;
  /** Distinct `sourcing_runs.source` values of the version's runs. */
  readonly runSources: readonly ProtectedAttributeRunSource[];
  /** Distinct `person_profile_snapshots.provider` values of its results. */
  readonly snapshotProviders: readonly ProtectedAttributeSnapshotProvider[];
  readonly strategyId: string;
  readonly strategyVersionId: string;
  readonly versionCreatedAt: string;
}

export interface ProtectedAttributeUsageSummary {
  readonly approvals: number;
  readonly companies: number;
  readonly completedRuns: number;
  readonly decisions: number;
  readonly evidencedResults: number;
  readonly rejections: number;
  readonly results: number;
  readonly roles: number;
  readonly runs: number;
  readonly versions: number;
  readonly versionsRunOnCrust: number;
  readonly versionsRunOnExa: number;
  /** Versions with at least one import run (a CSV or a LinkedIn URL list). */
  readonly versionsRunOnImport: number;
  readonly versionsWithEstimatedAge: number;
  readonly versionsWithInferredGender: number;
}

export interface ProtectedAttributeUsageRollup {
  readonly decisions: number;
  readonly id: string;
  readonly versions: number;
  /** Versions with at least one Crust run, and with at least one Exa run. A
   * version that holds both counts in both. */
  readonly versionsRunOnCrust: number;
  readonly versionsRunOnExa: number;
  readonly versionsRunOnImport: number;
  readonly withEstimatedAge: number;
  readonly withInferredGender: number;
}

export interface ProtectedAttributeUsageOptions {
  readonly companyId: string | null;
  readonly since: string | null;
}

const pageSize = 500;

const pageSql =
  "select * from private.load_protected_attribute_rule_usage($1::uuid, $2::timestamptz, $3::integer, $4::uuid)";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const isoTimestampPattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/u;

function text(value: unknown): string {
  if (typeof value !== "string") throw new Error("Expected a string column.");
  return value;
}

function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value))
    throw new Error("Expected an integer column.");
  return value;
}

function flag(value: unknown): boolean {
  if (typeof value !== "boolean") throw new Error("Expected a boolean column.");
  return value;
}

function closedList<Value extends string>(
  value: unknown,
  allowed: ReadonlySet<string>,
): readonly Value[] {
  if (
    !Array.isArray(value) ||
    !value.every((entry) => typeof entry === "string" && allowed.has(entry))
  ) {
    throw new Error("Expected a closed list column.");
  }
  return Object.freeze([...value] as Value[]);
}

function instant(value: unknown): string {
  if (!(value instanceof Date)) throw new Error("Expected a timestamp column.");
  return value.toISOString();
}

function readRow(row: Record<string, unknown>): ProtectedAttributeUsageRow {
  return {
    approveCount: count(row.approve_count),
    companyId: text(row.company_id),
    completedRunCount: count(row.completed_run_count),
    decisionCount: count(row.decision_count),
    evidencedResultCount: count(row.evidenced_result_count),
    hasEstimatedAge: flag(row.has_estimated_age),
    hasInferredGender: flag(row.has_inferred_gender),
    latestDecidedAt:
      row.latest_decided_at === null ? null : instant(row.latest_decided_at),
    rejectCount: count(row.reject_count),
    resultCount: count(row.result_count),
    roleId: text(row.role_id),
    runCount: count(row.run_count),
    runSources: closedList<ProtectedAttributeRunSource>(
      row.run_sources,
      runSources,
    ),
    snapshotProviders: closedList<ProtectedAttributeSnapshotProvider>(
      row.snapshot_providers,
      snapshotProviders,
    ),
    strategyId: text(row.strategy_id),
    strategyVersionId: text(row.strategy_version_id),
    versionCreatedAt: instant(row.version_created_at),
  };
}

/** Pages the door by keyset until a short page, so no version is skipped. */
export async function collectProtectedAttributeRuleUsage(
  worker: Client,
  options: ProtectedAttributeUsageOptions,
): Promise<readonly ProtectedAttributeUsageRow[]> {
  const rows: ProtectedAttributeUsageRow[] = [];
  let after: string | null = null;
  for (;;) {
    const page: QueryResult<Record<string, unknown>> = await worker.query(
      pageSql,
      [options.companyId, options.since, pageSize, after],
    );
    const read: ProtectedAttributeUsageRow[] = page.rows.map(readRow);
    rows.push(...read);
    if (read.length < pageSize) return Object.freeze(rows);
    after = read[read.length - 1]!.strategyVersionId;
  }
}

const ranOnCrust = (row: ProtectedAttributeUsageRow): boolean =>
  row.runSources.includes("crust_search");
const ranOnExa = (row: ProtectedAttributeUsageRow): boolean =>
  row.runSources.includes("exa_search");
const ranOnImport = (row: ProtectedAttributeUsageRow): boolean =>
  row.runSources.includes("candidate_csv") ||
  row.runSources.includes("linkedin_url_import");

export function summarizeProtectedAttributeRuleUsage(
  rows: readonly ProtectedAttributeUsageRow[],
): ProtectedAttributeUsageSummary {
  const sum = (pick: (row: ProtectedAttributeUsageRow) => number): number =>
    rows.reduce((total, row) => total + pick(row), 0);
  return {
    approvals: sum((row) => row.approveCount),
    companies: new Set(rows.map((row) => row.companyId)).size,
    completedRuns: sum((row) => row.completedRunCount),
    decisions: sum((row) => row.decisionCount),
    evidencedResults: sum((row) => row.evidencedResultCount),
    rejections: sum((row) => row.rejectCount),
    results: sum((row) => row.resultCount),
    roles: new Set(rows.map((row) => row.roleId)).size,
    runs: sum((row) => row.runCount),
    versions: rows.length,
    versionsRunOnCrust: rows.filter(ranOnCrust).length,
    versionsRunOnExa: rows.filter(ranOnExa).length,
    versionsRunOnImport: rows.filter(ranOnImport).length,
    versionsWithEstimatedAge: rows.filter((row) => row.hasEstimatedAge).length,
    versionsWithInferredGender: rows.filter((row) => row.hasInferredGender)
      .length,
  };
}

function rollupBy(
  rows: readonly ProtectedAttributeUsageRow[],
  key: (row: ProtectedAttributeUsageRow) => string,
): readonly ProtectedAttributeUsageRollup[] {
  const groups = new Map<string, ProtectedAttributeUsageRow[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group === undefined) groups.set(key(row), [row]);
    else group.push(row);
  }
  return [...groups.entries()]
    .map(([id, group]) => ({
      decisions: group.reduce((total, row) => total + row.decisionCount, 0),
      id,
      versions: group.length,
      versionsRunOnCrust: group.filter(ranOnCrust).length,
      versionsRunOnExa: group.filter(ranOnExa).length,
      versionsRunOnImport: group.filter(ranOnImport).length,
      withEstimatedAge: group.filter((row) => row.hasEstimatedAge).length,
      withInferredGender: group.filter((row) => row.hasInferredGender).length,
    }))
    .sort((left, right) => left.id.localeCompare(right.id));
}

export function rollupByCompany(
  rows: readonly ProtectedAttributeUsageRow[],
): readonly ProtectedAttributeUsageRollup[] {
  return rollupBy(rows, (row) => row.companyId);
}

export function rollupByRole(
  rows: readonly ProtectedAttributeUsageRow[],
): readonly ProtectedAttributeUsageRollup[] {
  return rollupBy(rows, (row) => row.roleId);
}

/** Parses `[--since <ISO timestamp>] [--company <uuid>]`; null when invalid. */
export function parseProtectedAttributeReportArguments(
  arguments_: readonly string[],
): ProtectedAttributeUsageOptions | null {
  let companyId: string | null = null;
  let since: string | null = null;
  for (let index = 0; index < arguments_.length; index += 2) {
    const name = arguments_[index];
    const value = arguments_[index + 1];
    if (value === undefined) return null;
    if (name === "--company" && companyId === null && uuidPattern.test(value))
      companyId = value.toLowerCase();
    else if (
      name === "--since" &&
      since === null &&
      isoTimestampPattern.test(value) &&
      !Number.isNaN(Date.parse(value))
    )
      since = new Date(value).toISOString();
    else return null;
  }
  return { companyId, since };
}

/** The provider lists as comma-joined cells, so the table prints them flat. */
export function tableRow(
  row: ProtectedAttributeUsageRow,
): Record<string, boolean | number | string | null> {
  const { runSources: sources, snapshotProviders: providers, ...rest } = row;
  return {
    ...rest,
    runSources: sources.join(",") || "none",
    snapshotProviders: providers.join(",") || "none",
  };
}

export async function runProtectedAttributeReportCli(
  arguments_: readonly string[],
): Promise<number> {
  const options = parseProtectedAttributeReportArguments(arguments_);
  if (options === null) {
    console.error(
      "Usage: pnpm local:sourcing:protected-attributes [--since <ISO timestamp>] [--company <uuid>]",
    );
    return 2;
  }
  const worker = new Client({
    connectionString: localWorkerDatabaseUrl,
    connectionTimeoutMillis: 2_000,
    query_timeout: 10_000,
  });
  await worker.connect();
  try {
    const rows = await collectProtectedAttributeRuleUsage(worker, options);
    if (rows.length === 0) {
      console.log(
        "No checklist version carries an inferred_gender or estimated_age rule on this stack.",
      );
      return 0;
    }
    console.table(rows.map(tableRow));
    console.log("\nBy Company:");
    console.table(rollupByCompany(rows));
    console.log("By Role:");
    console.table(rollupByRole(rows));
    console.log("Totals:");
    console.table([summarizeProtectedAttributeRuleUsage(rows)]);
  } finally {
    await worker.end();
  }
  return 0;
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runProtectedAttributeReportCli(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
  );
}
