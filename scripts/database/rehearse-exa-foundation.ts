import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "./local-database-connection.js";
import { prepareLocalSupabaseSession } from "./local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "./local-supabase-topology.js";
import {
  readMigrationInventory,
  type MigrationFile,
} from "./migration-contract.js";
import { migrationBodyStatements } from "./migration-transaction.js";
import {
  localSupabaseEnvironment,
  repositoryRoot,
  resolveSupabaseCliBinary,
} from "./supabase-cli.js";
import {
  localSupabaseApiPort,
  localSupabaseDatabasePort,
  localSupabaseShadowDatabasePort,
  localSupabaseSmtpPort,
  localSupabaseStudioPort,
} from "./supabase-runtime.js";
import {
  createIsolatedSupabaseHome,
  localSupabaseIdentity,
} from "./supabase-identity.js";

/**
 * Timed local rehearsal of the chat sourcing on Exa migrations over populated
 * tables. The migration 20261031000100 backfills every person profile snapshot,
 * retypes the company fact keys and revalidates the candidate evaluation check
 * under a 120 second statement budget, and no seed holds those rows, so the
 * checked migrations have only ever run on empty tables.
 *
 * It writes only while it holds the local Supabase lifecycle lock and the
 * topology of this worktree's stack is verified ready, as the development seed
 * does, because the fixed local database port is shared by every worktree.
 * `--reset-to-base` resets that verified stack to the base revision under the
 * same lock. The script then runs the remaining checked migrations statement by
 * statement with a wall clock and compares what the tables hold before and
 * after. Rows are synthetic and are stored with triggers off, so nothing here
 * touches a hosted database or a provider. It leaves the database at the target
 * revision with synthetic rows: run `pnpm local:setup` afterwards.
 */
export const baseRevision = "20261030235629";
export const baseFloor = "20261030202059";
export const targetRevision = "20261102070056";
export const targetFloor = "20261101021046";

export interface Queryable {
  readonly query: (
    sql: string,
    values?: readonly unknown[],
  ) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
}

export interface RehearsalScale {
  readonly snapshots: number;
  readonly evaluations: number;
  readonly companies: number;
  readonly headcountPoints: number;
  readonly fundingRounds: number;
}

export const defaultScale: RehearsalScale = Object.freeze({
  snapshots: 200_000,
  evaluations: 150_000,
  companies: 20_000,
  headcountPoints: 12,
  fundingRounds: 3,
});

export interface StatementTiming {
  readonly version: string;
  readonly label: string;
  readonly milliseconds: number;
  readonly budgetMilliseconds: number | null;
}

export interface MigrationFailure extends StatementTiming {
  readonly message: string;
}

const budgetUnits = { ms: 1, s: 1000, min: 60_000 } as const;

/** The statement budget each statement runs under, as the migration sets it. */
export function statementBudgets(
  statements: readonly string[],
): readonly (number | null)[] {
  let budget: number | null = null;
  return statements.map((statement) => {
    const match =
      /^\s*set\s+local\s+statement_timeout\s*=\s*(?:'(\d+)\s*(ms|s|min)?'|(\d+))\s*;?\s*$/iu.exec(
        statement,
      );
    if (match !== null) {
      const value = Number(match[1] ?? match[3]);
      const unit = (match[2]?.toLowerCase() ??
        "ms") as keyof typeof budgetUnits;
      budget = value === 0 ? null : value * budgetUnits[unit];
    }
    return budget;
  });
}

export function statementLabel(statement: string): string {
  const withoutComments = statement
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join(" ");
  const condensed = withoutComments.replace(/\s+/gu, " ").trim();
  return condensed.length > 110 ? `${condensed.slice(0, 107)}...` : condensed;
}

export function seedStatements(scale: RehearsalScale): readonly string[] {
  assert.ok(scale.evaluations <= scale.snapshots);
  assert.ok(scale.fundingRounds <= 5);
  const checklist = `pg_catalog.jsonb_build_object(
      'schemaVersion', shape.version,
      'closeness', 1,
      'judgement', pg_catalog.jsonb_build_object('state', shape.judged),
      'requirements', (
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', 'requirement-' || requirement.n,
          'status', 'pass',
          'closeness', 1,
          'evidence', pg_catalog.jsonb_build_object(
            'employer', 'Synthetic Employer ' || requirement.n,
            'months', 24,
            'note', pg_catalog.repeat(pg_catalog.md5(shape.i::text || requirement.n::text), 6)),
          'judgement', pg_catalog.jsonb_build_object(
            'verdict', 'met',
            'reason', pg_catalog.repeat(pg_catalog.md5(requirement.n::text || shape.i::text), 6))))
        from pg_catalog.generate_series(1, 10) as requirement(n))
    ) || case when shape.version = 6
      then pg_catalog.jsonb_build_object('evaluatorVersion', 1)
      else '{}'::pg_catalog.jsonb end`;
  return Object.freeze([
    `insert into app.person_profile_snapshots (
       id, person_id, profile_schema_version, full_name, current_title,
       profile_json, content_checksum, observed_at, evidence_scope,
       profile_redacted_at
     )
     select
       pg_catalog.md5('snapshot-' || series.i)::pg_catalog.uuid,
       pg_catalog.md5('person-' || (series.i % 100000))::pg_catalog.uuid,
       4,
       'Synthetic Person ' || series.i,
       'Synthetic Title',
       case when series.i % 20 in (0, 7)
         then '{"redacted":true}'::pg_catalog.jsonb
         else pg_catalog.jsonb_build_object(
           'schemaVersion', 4,
           'fullName', 'Synthetic Person ' || series.i,
           'positions', (
             select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'title', 'Role ' || pos.n,
               'employer', 'Synthetic Employer ' || pos.n,
               'summary', pg_catalog.repeat(pg_catalog.md5(series.i::text || pos.n::text), 6)))
             from pg_catalog.generate_series(1, 8) as pos(n)))
       end,
       pg_catalog.md5('checksum-' || series.i),
       pg_catalog.now() - ((series.i % 365) * interval '1 day'),
       case series.i % 10
         when 9 then 'import'
         when 6 then 'profile_enrich'
         when 7 then 'profile_enrich'
         when 8 then 'profile_enrich'
         else 'search'
       end,
       case when series.i % 20 in (0, 7) then pg_catalog.now() end
     from pg_catalog.generate_series(1, ${scale.snapshots}) as series(i)`,
    `insert into app.candidate_evaluations (
       id, sourcing_run_result_id, role_id, person_id, strategy_version_id,
       profile_snapshot_id, ai_run_id, score, tier, ranking_reason,
       thresholds_version, evaluation_kind, checklist_evidence_json
     )
     select
       pg_catalog.md5('evaluation-' || shape.i)::pg_catalog.uuid,
       pg_catalog.md5('result-' || shape.i)::pg_catalog.uuid,
       pg_catalog.md5('role-' || (shape.i % 500))::pg_catalog.uuid,
       pg_catalog.md5('person-' || (shape.i % 100000))::pg_catalog.uuid,
       pg_catalog.md5('strategy-' || (shape.i % 2000))::pg_catalog.uuid,
       pg_catalog.md5('snapshot-' || shape.i)::pg_catalog.uuid,
       case when shape.k in (6, 9)
         then null else pg_catalog.md5('ai-' || shape.i)::pg_catalog.uuid end,
       case when shape.k = 9 then null when shape.k < 3 then 90 else 70 end,
       case when shape.k = 9 then null when shape.k < 3 then 1 else 2 end,
       case when shape.k = 9 then 'no_scorable_ranking_criteria'
         when shape.k = 8 then 'Synthetic ranking reason'
         when shape.k < 3 then 'checklist_match'
         else 'checklist_near_miss' end,
       1,
       case when shape.k = 9 then 'not_ranked'
         when shape.k = 8 then 'judgement'
         else 'checklist' end,
       case when shape.k >= 8 then null else ${checklist} end
     from (
       select series.i, series.i % 10 as k,
         case when series.i % 10 = 7 then 5 else 6 end as version,
         case when series.i % 10 = 6 then 'none' else 'complete' end as judged
       from pg_catalog.generate_series(1, ${scale.evaluations}) as series(i)
     ) as shape`,
    `insert into app.company_facts (
       provider_company_id, name, year_founded, headcount_total,
       total_investment_usd, last_round_type, snapshot_observed_at,
       history_status, history_observed_at, history_from, history_to
     )
     select
       series.i, 'Synthetic Company ' || series.i, 1990 + (series.i % 35),
       10 + (series.i % 5000), (series.i % 900) * 1000000, 'series_a',
       pg_catalog.now(), 'complete', pg_catalog.now(),
       date '2025-01-01', date '2025-12-01'
     from pg_catalog.generate_series(1, ${scale.companies}) as series(i)`,
    `insert into app.company_headcount_history (provider_company_id, observed_on, headcount)
     select company.i, (date '2025-01-01' + (hc.n * interval '1 month'))::date,
       10 + (company.i % 5000) + hc.n
     from pg_catalog.generate_series(1, ${scale.companies}) as company(i)
     cross join pg_catalog.generate_series(0, ${scale.headcountPoints - 1}) as hc(n)`,
    `insert into app.company_funding_rounds (provider_company_id, announced_on, round_type, amount_usd)
     select company.i, (date '2018-01-01' + (rnd.n * interval '1 year'))::date,
       (array['seed', 'series_a', 'series_b', 'series_c', 'series_d'])[1 + rnd.n],
       (company.i % 90) * 1000000
     from pg_catalog.generate_series(1, ${scale.companies}) as company(i)
     cross join pg_catalog.generate_series(0, ${scale.fundingRounds - 1}) as rnd(n)`,
  ]);
}

const fingerprintSql = `
  select
    (select pg_catalog.count(*) from app.person_profile_snapshots) as snapshots,
    (select pg_catalog.count(*) from app.person_profile_snapshots
      where profile_redacted_at is not null) as redacted_snapshots,
    (select pg_catalog.string_agg(grouped.evidence_scope || ':' || grouped.n, ',' order by grouped.evidence_scope)
      from (select evidence_scope, pg_catalog.count(*) as n
        from app.person_profile_snapshots group by evidence_scope) as grouped) as snapshot_scopes,
    (select pg_catalog.count(*) from app.candidate_evaluations) as evaluations,
    (select pg_catalog.string_agg(grouped.shape || ':' || grouped.n, ',' order by grouped.shape)
      from (select evaluation_kind || '/' || coalesce(checklist_evidence_json ->> 'schemaVersion', '-') as shape,
          pg_catalog.count(*) as n
        from app.candidate_evaluations group by 1) as grouped) as evaluation_shapes,
    (select pg_catalog.count(*) from app.company_facts) as companies,
    (select pg_catalog.sum(provider_company_id::bigint) from app.company_facts) as company_id_sum,
    (select pg_catalog.count(*) from app.company_headcount_history) as headcount_rows,
    (select pg_catalog.sum(headcount) from app.company_headcount_history) as headcount_sum,
    (select pg_catalog.count(*) from app.company_funding_rounds) as funding_rows`;

export async function fingerprint(
  database: Queryable,
): Promise<Record<string, unknown>> {
  const result = await database.query(fingerprintSql);
  const row = result.rows[0];
  assert.ok(row !== undefined);
  return row;
}

/** Refuse anything but a reset-to-base database that holds none of the tables' rows. */
export async function assertRehearsalBase(database: Queryable): Promise<void> {
  const ledger = await database.query(
    `select revision, minimum_runtime_revision
     from app.schema_revisions order by revision desc limit 1`,
  );
  assert.deepEqual(
    ledger.rows,
    [{ revision: baseRevision, minimum_runtime_revision: baseFloor }],
    `The database must be reset to ${baseRevision} first: rerun with --reset-to-base to reset the verified local stack to it under the local lifecycle lock.`,
  );
  const counts = await database.query(
    `select
       (select pg_catalog.count(*) from app.person_profile_snapshots) as snapshots,
       (select pg_catalog.count(*) from app.candidate_evaluations) as evaluations,
       (select pg_catalog.count(*) from app.company_facts) as companies`,
  );
  assert.deepEqual(
    counts.rows,
    [{ snapshots: "0", evaluations: "0", companies: "0" }],
    "The rehearsal seeds an empty database only.",
  );
}

export async function seed(
  database: Queryable,
  scale: RehearsalScale,
): Promise<number> {
  const started = performance.now();
  await database.query("begin");
  try {
    await database.query("set local statement_timeout = 0");
    await database.query("set local session_replication_role = replica");
    await database.query("set local role provena_migrator");
    for (const statement of seedStatements(scale))
      await database.query(statement);
    await database.query("reset role");
    await database.query("commit");
  } catch (error) {
    await database.query("rollback").catch(() => undefined);
    throw error;
  }
  await database.query("set role provena_migrator");
  try {
    for (const table of [
      "person_profile_snapshots",
      "candidate_evaluations",
      "company_facts",
      "company_headcount_history",
      "company_funding_rounds",
    ])
      await database.query(`analyze app.${table}`);
  } finally {
    await database.query("reset role");
  }
  return performance.now() - started;
}

export interface MigrationRun {
  readonly timings: readonly StatementTiming[];
  readonly failure: MigrationFailure | null;
}

/** Apply each migration atomically, as the CLI does, timing every statement. */
export async function migrate(
  database: Queryable,
  migrations: readonly MigrationFile[],
  clock: () => number = () => performance.now(),
): Promise<MigrationRun> {
  const timings: StatementTiming[] = [];
  for (const migration of migrations) {
    const statements = migrationBodyStatements(migration);
    const budgets = statementBudgets(statements);
    await database.query("begin");
    for (const [index, statement] of statements.entries()) {
      const started = clock();
      const timing = (): StatementTiming => ({
        version: migration.version,
        label: statementLabel(statement),
        milliseconds: clock() - started,
        budgetMilliseconds: budgets[index] ?? null,
      });
      try {
        await database.query(statement);
      } catch (error) {
        await database.query("rollback").catch(() => undefined);
        return {
          timings,
          failure: {
            ...timing(),
            message: error instanceof Error ? error.message : String(error),
          },
        };
      }
      timings.push(timing());
    }
    await database.query("reset role");
    await database.query(
      `insert into supabase_migrations.schema_migrations(version, name, statements)
       values ($1, $2, $3)`,
      [migration.version, migration.name, migration.statements],
    );
    await database.query("commit");
  }
  return { timings, failure: null };
}

const afterChecks: readonly (readonly [string, string])[] = Object.freeze([
  [
    "every snapshot has a provider",
    `select pg_catalog.count(*) from app.person_profile_snapshots where provider is null`,
  ],
  [
    "import snapshots are import and search or profile_enrich snapshots are crust",
    `select pg_catalog.count(*) from app.person_profile_snapshots
     where provider is distinct from case evidence_scope when 'import' then 'import' else 'crust' end`,
  ],
  [
    "redacted snapshots are still the content-free marker",
    `select pg_catalog.count(*) from app.person_profile_snapshots
     where profile_redacted_at is not null
       and profile_json is distinct from '{"redacted":true}'::pg_catalog.jsonb`,
  ],
  [
    "the snapshot immutability trigger is enabled",
    `select 1 - pg_catalog.count(*) from pg_catalog.pg_trigger
     where tgrelid = 'app.person_profile_snapshots'::pg_catalog.regclass
       and tgname = 'person_profile_snapshots_immutable' and tgenabled = 'O'`,
  ],
  [
    "every company fact, history point and round is a crust row",
    `select (select pg_catalog.count(*) from app.company_facts where provider <> 'crust')
       + (select pg_catalog.count(*) from app.company_headcount_history where provider <> 'crust')
       + (select pg_catalog.count(*) from app.company_funding_rounds where provider <> 'crust')`,
  ],
  [
    "every history point and round joins its company fact",
    `select (select pg_catalog.count(*) from app.company_headcount_history as history
         left join app.company_facts as fact
           on (fact.provider, fact.provider_company_id) = (history.provider, history.provider_company_id)
         where fact.provider_company_id is null)
       + (select pg_catalog.count(*) from app.company_funding_rounds as round_row
         left join app.company_facts as fact
           on (fact.provider, fact.provider_company_id) = (round_row.provider, round_row.provider_company_id)
         where fact.provider_company_id is null)`,
  ],
  [
    "no constraint on the rewritten tables is left unvalidated",
    `select pg_catalog.count(*) from pg_catalog.pg_constraint
     where conrelid in (
       'app.person_profile_snapshots'::pg_catalog.regclass,
       'app.candidate_evaluations'::pg_catalog.regclass,
       'app.company_facts'::pg_catalog.regclass,
       'app.company_headcount_history'::pg_catalog.regclass,
       'app.company_funding_rounds'::pg_catalog.regclass)
       and not convalidated`,
  ],
]);

/** Every check counts offending rows, so a passing check answers zero. */
export async function verifyAfter(
  database: Queryable,
  before: Record<string, unknown>,
): Promise<readonly string[]> {
  const failures: string[] = [];
  const after = await fingerprint(database);
  for (const [key, expected] of Object.entries(before)) {
    if (after[key] !== expected)
      failures.push(
        `${key} changed: ${String(expected)} before, ${String(after[key])} after`,
      );
  }
  for (const [description, sql] of afterChecks) {
    const result = await database.query(sql);
    const offending = Object.values(result.rows[0] ?? { offending: "?" })[0];
    if (String(offending) !== "0")
      failures.push(`${description}: ${String(offending)} offending`);
  }
  const ledger = await database.query(
    `select revision, minimum_runtime_revision
     from app.schema_revisions order by revision desc limit 1`,
  );
  const head = ledger.rows[0];
  if (
    head?.revision !== targetRevision ||
    head.minimum_runtime_revision !== targetFloor
  )
    failures.push(
      `ledger is ${String(head?.revision)}/${String(head?.minimum_runtime_revision)}, expected ${targetRevision}/${targetFloor}`,
    );
  return failures;
}

function seconds(milliseconds: number): string {
  return `${(milliseconds / 1000).toFixed(2)}s`;
}

export function formatReport(
  scale: RehearsalScale,
  seedMilliseconds: number,
  run: MigrationRun,
  failures: readonly string[],
  thresholdMilliseconds: number,
): readonly string[] {
  const lines = [
    `Rows: ${scale.snapshots} snapshots, ${scale.evaluations} evaluations, ${scale.companies} companies, ${scale.companies * scale.headcountPoints} headcount points, ${scale.companies * scale.fundingRounds} funding rounds (seeded in ${seconds(seedMilliseconds)})`,
    `Statements over ${seconds(thresholdMilliseconds)}, against the budget the migration sets:`,
  ];
  const slow = run.timings.filter(
    (timing) => timing.milliseconds > thresholdMilliseconds,
  );
  if (slow.length === 0) lines.push("  none");
  for (const timing of slow) {
    const budget =
      timing.budgetMilliseconds === null
        ? "no budget set"
        : `budget ${seconds(timing.budgetMilliseconds)}, ${Math.round((timing.milliseconds / timing.budgetMilliseconds) * 100)}% used`;
    lines.push(
      `  ${timing.version} ${seconds(timing.milliseconds)} (${budget}): ${timing.label}`,
    );
  }
  const perMigration = new Map<string, number>();
  for (const timing of run.timings)
    perMigration.set(
      timing.version,
      (perMigration.get(timing.version) ?? 0) + timing.milliseconds,
    );
  lines.push("Statement time per migration:");
  for (const [version, total] of perMigration)
    lines.push(`  ${version} ${seconds(total)}`);
  if (run.failure !== null) {
    const budget =
      run.failure.budgetMilliseconds === null
        ? "no budget set"
        : `budget ${seconds(run.failure.budgetMilliseconds)}`;
    lines.push(
      `FAILED ${run.failure.version} after ${seconds(run.failure.milliseconds)} (${budget}): ${run.failure.label}`,
      `  ${run.failure.message}`,
    );
  }
  lines.push(
    failures.length === 0 && run.failure === null
      ? "Verification: every row count, fingerprint and backfilled value is as expected."
      : `Verification failures: ${failures.length === 0 ? "not run after a failed migration" : failures.join("; ")}`,
  );
  return lines;
}

export function parseScale(
  argumentsList: readonly string[],
): RehearsalScale & { readonly thresholdMilliseconds: number } {
  const values: Record<string, number> = {
    snapshots: defaultScale.snapshots,
    evaluations: defaultScale.evaluations,
    companies: defaultScale.companies,
    headcountPoints: defaultScale.headcountPoints,
    fundingRounds: defaultScale.fundingRounds,
    thresholdMilliseconds: 1000,
  };
  const names: Record<string, string> = {
    "--snapshots": "snapshots",
    "--evaluations": "evaluations",
    "--companies": "companies",
    "--headcount-points": "headcountPoints",
    "--funding-rounds": "fundingRounds",
    "--threshold-ms": "thresholdMilliseconds",
  };
  for (const argument of argumentsList) {
    if (
      argument === "--confirm-disposable-local" ||
      argument === "--reset-to-base"
    )
      continue;
    const [flag, raw] = argument.split("=");
    const name = flag === undefined ? undefined : names[flag];
    const value = Number(raw);
    if (
      name === undefined ||
      raw === undefined ||
      !Number.isInteger(value) ||
      value < 1 ||
      value > 5_000_000
    )
      throw new Error(`Unrecognized or out of range argument: ${argument}`);
    values[name] = value;
  }
  const scale = {
    snapshots: values["snapshots"]!,
    evaluations: values["evaluations"]!,
    companies: values["companies"]!,
    headcountPoints: values["headcountPoints"]!,
    fundingRounds: values["fundingRounds"]!,
    thresholdMilliseconds: values["thresholdMilliseconds"]!,
  };
  if (scale.evaluations > scale.snapshots || scale.fundingRounds > 5)
    throw new Error(
      "Evaluations cannot exceed snapshots and funding rounds cannot exceed 5.",
    );
  return scale;
}

type RehearsalClient = Queryable & {
  readonly connect: () => Promise<unknown>;
  readonly end: () => Promise<unknown>;
};

export interface RehearsalDependencies {
  readonly createClient: () => RehearsalClient;
  readonly prepareSession: typeof prepareLocalSupabaseSession;
  readonly resetToBase: () => void;
  readonly verifyTopology: typeof verifyLocalSupabaseTopology;
}

/** Reset the verified local stack to the base revision, as `db reset` does for the head. */
export function resetLocalDatabaseToBase(): void {
  const home = createIsolatedSupabaseHome();
  try {
    const result = spawnSync(
      resolveSupabaseCliBinary(),
      [
        "--workdir",
        localSupabaseIdentity.workdir,
        "--network-id",
        localSupabaseIdentity.networkId,
        "db",
        "reset",
        "--local",
        "--version",
        baseRevision,
        "--no-seed",
        "--yes",
      ],
      {
        cwd: localSupabaseIdentity.workdir,
        encoding: "utf8",
        env: localSupabaseEnvironment({
          apiPort: localSupabaseApiPort,
          databasePort: localSupabaseDatabasePort,
          homeDirectory: home.directory,
          projectId: localSupabaseIdentity.projectId,
          shadowPort: localSupabaseShadowDatabasePort,
          smtpPort: localSupabaseSmtpPort,
          studioPort: localSupabaseStudioPort,
        }),
        shell: false,
        stdio: ["ignore", "ignore", "ignore"],
      },
    );
    if (result.status !== 0)
      throw new Error(`The reset to ${baseRevision} did not complete.`);
  } finally {
    home.dispose();
  }
}

export const systemRehearsalDependencies: RehearsalDependencies = {
  createClient: () =>
    new Client({
      connectionString: resolveLocalDatabaseConnectionUrl(),
      application_name: "provena_exa_foundation_rehearsal",
      query_timeout: 15 * 60 * 1000,
    }),
  prepareSession: prepareLocalSupabaseSession,
  resetToBase: resetLocalDatabaseToBase,
  verifyTopology: verifyLocalSupabaseTopology,
};

/**
 * Hold the local lifecycle lock and prove this worktree owns the stack on the
 * fixed port before connecting, or refuse without ever connecting.
 */
export async function withVerifiedLocalDatabase<T>(
  options: { readonly resetToBase: boolean },
  dependencies: RehearsalDependencies,
  work: (database: Queryable) => Promise<T>,
): Promise<T | "refused"> {
  const prepared = dependencies.prepareSession();
  if (!("session" in prepared)) return "refused";
  try {
    const verified = async (): Promise<boolean> => {
      const topology = await dependencies.verifyTopology(
        prepared.session.runtime,
      );
      return "state" in topology && topology.state === "ready";
    };
    if (!(await verified())) return "refused";
    if (options.resetToBase) {
      dependencies.resetToBase();
      if (!(await verified())) return "refused";
    }
    const client = dependencies.createClient();
    await client.connect();
    try {
      return await work(client);
    } finally {
      await client.end();
    }
  } finally {
    prepared.session.dispose();
  }
}

export async function runRehearsal(
  argumentsList: readonly string[],
  dependencies: RehearsalDependencies = systemRehearsalDependencies,
): Promise<number> {
  if (!argumentsList.includes("--confirm-disposable-local")) {
    console.error(
      "Refusing to run without --confirm-disposable-local: this seeds synthetic rows into the local database and leaves it at the target revision.",
    );
    return 2;
  }
  const options = parseScale(argumentsList);
  const inventory = await readMigrationInventory(
    repositoryRoot,
    path.join(repositoryRoot, "supabase", "migrations"),
    { isIgnored: () => false, isTracked: () => true },
  );
  const pending = inventory.filter(({ version }) => version > baseRevision);
  assert.equal(pending.at(-1)?.version, targetRevision);
  const outcome = await withVerifiedLocalDatabase(
    { resetToBase: argumentsList.includes("--reset-to-base") },
    dependencies,
    async (database) => {
      await assertRehearsalBase(database);
      const seedMilliseconds = await seed(database, options);
      const before = await fingerprint(database);
      const run = await migrate(database, pending);
      const failures =
        run.failure === null ? await verifyAfter(database, before) : [];
      for (const line of formatReport(
        options,
        seedMilliseconds,
        run,
        failures,
        options.thresholdMilliseconds,
      ))
        console.log(line);
      return run.failure === null && failures.length === 0 ? 0 : 1;
    },
  );
  if (outcome === "refused") {
    console.error(
      "Refusing to run: the local Supabase lifecycle lock is busy or this worktree's stack is not verified ready. Run pnpm supabase:start from this worktree first.",
    );
    return 2;
  }
  return outcome;
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  runRehearsal(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
