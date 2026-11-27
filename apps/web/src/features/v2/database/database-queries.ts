import type { SampleMarketCompany } from "../sample-data/database";

export type DatabaseView = "companies" | "signals" | "people" | "runs";

export const databaseViews = [
  "companies",
  "signals",
  "people",
  "runs",
] as const satisfies readonly DatabaseView[];

/** The table behind each view. Column order in the ORDER BY matches the rows. */
export const databaseTableNames = {
  companies: "market_companies",
  signals: "market_signals",
  people: "people",
  runs: "market_refresh_runs",
} as const satisfies Record<DatabaseView, string>;

/** The tables behind a company's detail, named under each block. */
export const detailTableNames = {
  headcount: "market_company_headcount_points",
  signals: "market_signals",
  history: "market_signal_changes, market_company_snapshots",
} as const;

/** The query each view runs, shown as a record value and never as copy. */
export const databaseQueries = {
  companies:
    "SELECT * FROM market_companies ORDER BY tracking_status DESC, openness_score DESC, name;",
  signals:
    "SELECT * FROM market_signals WHERE is_live ORDER BY occurred_on DESC;",
  people:
    "SELECT * FROM people JOIN person_profile_snapshots ON person_profile_snapshots.id = people.current_profile_snapshot_id ORDER BY people.created_at DESC;",
  runs: "SELECT * FROM market_refresh_runs ORDER BY created_at DESC;",
} as const satisfies Record<DatabaseView, string>;

export function companyDetailQuery(
  company: Pick<SampleMarketCompany, "name">,
): string {
  return `SELECT * FROM market_companies WHERE name = '${company.name}';`;
}
