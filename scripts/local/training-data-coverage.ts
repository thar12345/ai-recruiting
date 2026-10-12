import { pathToFileURL } from "node:url";

import { Client, type QueryResult } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

/**
 * PRO-352. A free, provider-free, read-only report of how much of the
 * sourcing-judge training data this stack has actually collected, per UTC
 * calendar week or month of the decision. It reads the local disposable stack
 * only (the connection is the pinned local owner URL and the script takes no
 * connection option) and prints counts and percentages: never a row
 * identifier, a name, a profile or any free text.
 *
 * Every number below is defined by the project's "Training-data collection"
 * goal and gaps, and by PRO-352's own list of what the report prints. Each
 * definition is quoted beside the code that computes it:
 *
 *  - decisions: "Decision -> everything: app.review_actions" -- the terminal
 *    Approve and Reject rows, bucketed by `review_actions.occurred_at`. The
 *    retired Skip action is not a decision, as in
 *    `private.load_candidate_decision_lineage`.
 *  - context % (gap 6): "Decision context: no page/band tab/filter/view
 *    mode/ordinal/page size/dwell recorded" -- decisions whose
 *    `decision_context_json` is stored.
 *  - approval tags % (gap 2): "Approval reasons: none" -- of the Approvals,
 *    those whose linked `cpl_approval` feedback event carries at least one tag.
 *    Only an Approval can carry one, so the denominator is Approvals.
 *  - corrections % (gap 3): "Per-criterion corrections: no table" -- decisions
 *    with at least one `criterion_verdict_corrections` row. A row exists only
 *    where the Member disagreed with the judge, so this is a disagreement
 *    rate, not a capture rate.
 *  - judged % ("fully versioned"): decisions whose result has a judge run with
 *    a prompt version.
 *  - client decision / reply label % (gap 4: "Joins need 4-6 hops"): decisions
 *    whose Candidacy's latest submission has a `submission_decisions` row, or
 *    whose latest reply has a current label, as
 *    `private.load_candidate_decision_lineage` follows them.
 *  - introduced / post-intro stage % (gap 4: "Downstream: ... scheduled,
 *    interviewing, offer"): decisions whose Candidacy has reached `introduced`
 *    or later, and the subset that reached `scheduled`, `interviewing` or
 *    `offer` -- the lineage door's `post_intro_state`.
 *  - data-use % (gap 7, governance (a)): "a company with no 'allowed' policy
 *    effective at a decision's occurred_at is excluded from any export (fail
 *    closed)" -- decisions for which
 *    `private.company_training_use_allowed_at(company, occurred_at)` is true.
 *  - calibration samples (gap 5: "Unbiased labels"): `sourcing_label_samples`
 *    rows by `drawn_at` and by `labelled_at`, and the share of the samples
 *    drawn in the period that have since been labelled.
 *
 * Outcomes are attributed to the period of the decision they follow, so the
 * newest periods read lower on every joinability line until their outcomes
 * happen. A percentage with no rows behind it prints `n/a`.
 *
 * Run after `pnpm local:setup`, ideally after the browser suite has left
 * decisions, stages and samples behind. It never seeds anything.
 */

const periodKinds = ["week", "month"] as const;
export type PeriodKind = (typeof periodKinds)[number];

export interface CoverageOptions {
  readonly period: PeriodKind;
  readonly since: Date;
}

export interface DecisionFact {
  readonly action: "approve" | "reject";
  readonly consentAllowed: boolean;
  readonly decidedAt: Date;
  readonly hasApprovalTags: boolean;
  readonly hasContext: boolean;
  readonly hasCorrections: boolean;
  readonly reviewActionId: string;
}

export interface LineageFact {
  readonly hasClientDecision: boolean;
  readonly hasReplyLabel: boolean;
  readonly introduced: boolean;
  readonly judged: boolean;
  readonly postIntroStage: boolean;
  readonly reviewActionId: string;
}

export interface JoinedDecision extends DecisionFact {
  readonly lineage: LineageFact;
}

export interface SampleFact {
  readonly drawnAt: Date;
  readonly labelledAt: Date | null;
}

export interface CoverageRow {
  readonly approvalTagsPercent: number | null;
  readonly approvals: number;
  readonly clientDecisionPercent: number | null;
  readonly consentPercent: number | null;
  readonly contextPercent: number | null;
  readonly correctionsPercent: number | null;
  readonly decisions: number;
  readonly drawnLabelledPercent: number | null;
  readonly introducedPercent: number | null;
  readonly judgedPercent: number | null;
  readonly period: string;
  readonly postIntroStagePercent: number | null;
  readonly replyLabelPercent: number | null;
  readonly samplesDrawn: number;
  readonly samplesLabelled: number;
}

export interface JoinResult {
  readonly joined: readonly JoinedDecision[];
  readonly unlinked: number;
}

type UsageRequest = { readonly usage: true };

const usageText =
  "Usage: pnpm local:training-data:coverage [--period=week|month] [--since=YYYY-MM-DD]";
const defaultWindowDays = 90;
const lineagePageSize = 500;
const dayMs = 86_400_000;

function utcMidnight(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

export function parseArguments(
  arguments_: readonly string[],
  now: Date,
): CoverageOptions | UsageRequest {
  let period: PeriodKind = "week";
  let since = new Date(utcMidnight(now).getTime() - defaultWindowDays * dayMs);
  const seen = new Set<string>();
  for (const argument of arguments_) {
    const separator = argument.indexOf("=");
    const name = separator === -1 ? argument : argument.slice(0, separator);
    const value = separator === -1 ? "" : argument.slice(separator + 1);
    if (seen.has(name)) return { usage: true };
    seen.add(name);
    if (name === "--period") {
      const kind = periodKinds.find((candidate) => candidate === value);
      if (kind === undefined) return { usage: true };
      period = kind;
    } else if (name === "--since") {
      const parsed = /^\d{4}-\d{2}-\d{2}$/u.test(value)
        ? new Date(`${value}T00:00:00.000Z`)
        : null;
      if (
        parsed === null ||
        Number.isNaN(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== value
      ) {
        return { usage: true };
      }
      since = parsed;
    } else {
      return { usage: true };
    }
  }
  return { period, since };
}

/** The first instant of the UTC calendar week (Monday) or month holding `date`. */
export function periodStart(date: Date, period: PeriodKind): Date {
  if (period === "month") {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  }
  const midnight = utcMidnight(date);
  const daysSinceMonday = (midnight.getUTCDay() + 6) % 7;
  return new Date(midnight.getTime() - daysSinceMonday * dayMs);
}

function nextPeriodStart(start: Date, period: PeriodKind): Date {
  return period === "month"
    ? new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1))
    : new Date(start.getTime() + 7 * dayMs);
}

function isoWeekNumber(monday: Date): number {
  const thursday = new Date(monday.getTime() + 3 * dayMs);
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  return Math.floor((thursday.getTime() - yearStart) / (7 * dayMs)) + 1;
}

/** `2026-W41 (2026-10-05)` for a week, `2026-10` for a month. */
export function periodKey(date: Date, period: PeriodKind): string {
  const start = periodStart(date, period);
  if (period === "month") return start.toISOString().slice(0, 7);
  const isoYear = new Date(start.getTime() + 3 * dayMs).getUTCFullYear();
  const week = String(isoWeekNumber(start)).padStart(2, "0");
  return `${isoYear}-W${week} (${start.toISOString().slice(0, 10)})`;
}

function percent(numerator: number, denominator: number): number | null {
  return denominator === 0
    ? null
    : Math.round((numerator / denominator) * 1000) / 10;
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/**
 * One row per terminal decision since `since`, with the flags only the owner
 * can read: the stored presentation context, the linked approval feedback, the
 * corrections and the data-use policy in force when the decision was taken.
 * `company_training_use_allowed_at` never returns null, so a Company with no
 * policy reads as not allowed.
 */
export async function readDecisionFacts(
  client: Pick<Client, "query">,
  since: Date,
): Promise<readonly DecisionFact[]> {
  const result = await client.query<{
    action: "approve" | "reject";
    consent_allowed: boolean;
    decided_at: Date | string;
    has_approval_tags: boolean;
    has_context: boolean;
    has_corrections: boolean;
    review_action_id: string;
  }>(
    `select review.id::text as review_action_id,
            review.action::text as action,
            review.occurred_at as decided_at,
            review.decision_context_json is not null as has_context,
            approval.id is not null as has_approval_tags,
            exists (
              select 1
              from app.criterion_verdict_corrections correction
              where correction.review_action_id = review.id
            ) as has_corrections,
            private.company_training_use_allowed_at(
              role_row.company_id, review.occurred_at
            ) as consent_allowed
     from app.review_actions review
     join app.sourcing_run_results result
       on result.id = review.sourcing_run_result_id
     join app.roles role_row on role_row.id = result.role_id
     left join app.feedback_events approval
       on approval.id = review.feedback_event_id
      and approval.kind = 'cpl_approval'
      and jsonb_typeof(approval.structured_feedback_json -> 'tags') = 'array'
      and jsonb_array_length(approval.structured_feedback_json -> 'tags') >= 1
     where review.action in ('approve', 'reject')
       and review.occurred_at >= $1::timestamptz
     order by review.occurred_at, review.id`,
    [since.toISOString()],
  );
  return Object.freeze(
    result.rows.map((row) =>
      Object.freeze({
        action: row.action,
        consentAllowed: row.consent_allowed,
        decidedAt: toDate(row.decided_at),
        hasApprovalTags: row.action === "approve" && row.has_approval_tags,
        hasContext: row.has_context,
        hasCorrections: row.has_corrections,
        reviewActionId: row.review_action_id,
      }),
    ),
  );
}

interface LineageRow {
  has_client_decision: boolean;
  has_reply_label: boolean;
  introduced: boolean;
  judged: boolean;
  post_intro_stage: boolean;
  review_action_id: string;
}

/**
 * The lineage door takes exactly one Role or Company, so the read walks every
 * Company and pages each by keyset until a short page.
 */
export async function readLineageFacts(
  client: Pick<Client, "query">,
  since: Date,
): Promise<readonly LineageFact[]> {
  const companies = await client.query<{ id: string }>(
    "select id::text as id from app.companies order by id",
  );
  const facts: LineageFact[] = [];
  for (const company of companies.rows) {
    let cursor: string | null = null;
    for (;;) {
      const page: QueryResult<LineageRow> = await client.query<LineageRow>(
        `select lineage.review_action_id::text as review_action_id,
                lineage.judge_prompt_version_id is not null as judged,
                lineage.submission_decision_id is not null as has_client_decision,
                lineage.reply_label is not null as has_reply_label,
                lineage.post_intro_state is not null as introduced,
                coalesce(lineage.post_intro_state in (
                  'scheduled'::app.candidate_pipeline_state,
                  'interviewing'::app.candidate_pipeline_state,
                  'offer'::app.candidate_pipeline_state
                ), false) as post_intro_stage
         from private.load_candidate_decision_lineage(
           null::uuid, $1::uuid, $2::timestamptz, ${lineagePageSize}, $3::uuid
         ) lineage`,
        [company.id, since.toISOString(), cursor],
      );
      for (const row of page.rows) {
        facts.push(
          Object.freeze({
            hasClientDecision: row.has_client_decision,
            hasReplyLabel: row.has_reply_label,
            introduced: row.introduced,
            judged: row.judged,
            postIntroStage: row.post_intro_stage,
            reviewActionId: row.review_action_id,
          }),
        );
      }
      const last = page.rows.at(-1);
      if (page.rows.length < lineagePageSize || last === undefined) break;
      cursor = last.review_action_id;
    }
  }
  return Object.freeze(facts);
}

export async function readLabelSamples(
  client: Pick<Client, "query">,
  since: Date,
): Promise<readonly SampleFact[]> {
  const result = await client.query<{
    drawn_at: Date | string;
    labelled_at: Date | string | null;
  }>(
    `select drawn_at, labelled_at
     from app.sourcing_label_samples
     where drawn_at >= $1::timestamptz or labelled_at >= $1::timestamptz
     order by drawn_at, id`,
    [since.toISOString()],
  );
  return Object.freeze(
    result.rows.map((row) =>
      Object.freeze({
        drawnAt: toDate(row.drawn_at),
        labelledAt: row.labelled_at === null ? null : toDate(row.labelled_at),
      }),
    ),
  );
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

/**
 * A decision the lineage door did not return is counted in `unlinked` and
 * left out of the joinability lines. The door's joins are all foreign-key
 * backed, so a non-zero count means the two reads disagree.
 */
export function joinDecisions(
  decisions: readonly DecisionFact[],
  lineage: readonly LineageFact[],
): JoinResult {
  const byAction = new Map(lineage.map((fact) => [fact.reviewActionId, fact]));
  const joined: JoinedDecision[] = [];
  let unlinked = 0;
  for (const decision of decisions) {
    const fact = byAction.get(decision.reviewActionId);
    if (fact === undefined) unlinked += 1;
    else joined.push(Object.freeze({ ...decision, lineage: fact }));
  }
  return Object.freeze({ joined: Object.freeze(joined), unlinked });
}

interface Bucket {
  decisions: DecisionFact[];
  joined: JoinedDecision[];
  samplesDrawn: SampleFact[];
  samplesLabelled: number;
}

function count<T>(items: readonly T[], predicate: (item: T) => boolean) {
  return items.filter(predicate).length;
}

/**
 * Every period from `since` to `now` is returned, including empty ones, oldest
 * first. Decision metrics use all decisions of the period as the denominator
 * (approval tags use its Approvals); the joinability lines use the decisions
 * the lineage door returned.
 */
export function summarizeCoverage(
  decisions: readonly DecisionFact[],
  joined: readonly JoinedDecision[],
  samples: readonly SampleFact[],
  options: CoverageOptions,
  now: Date,
): readonly CoverageRow[] {
  const buckets = new Map<number, Bucket>();
  const bucketFor = (date: Date): Bucket => {
    const key = periodStart(date, options.period).getTime();
    let bucket = buckets.get(key);
    if (bucket === undefined) {
      bucket = {
        decisions: [],
        joined: [],
        samplesDrawn: [],
        samplesLabelled: 0,
      };
      buckets.set(key, bucket);
    }
    return bucket;
  };
  for (
    let start = periodStart(options.since, options.period);
    start.getTime() <= now.getTime();
    start = nextPeriodStart(start, options.period)
  ) {
    bucketFor(start);
  }
  for (const decision of decisions)
    bucketFor(decision.decidedAt).decisions.push(decision);
  for (const decision of joined)
    bucketFor(decision.decidedAt).joined.push(decision);
  for (const sample of samples) {
    if (sample.drawnAt.getTime() >= options.since.getTime()) {
      bucketFor(sample.drawnAt).samplesDrawn.push(sample);
    }
    if (
      sample.labelledAt !== null &&
      sample.labelledAt.getTime() >= options.since.getTime()
    ) {
      bucketFor(sample.labelledAt).samplesLabelled += 1;
    }
  }
  return Object.freeze(
    [...buckets.entries()]
      .sort(([left], [right]) => left - right)
      .map(([start, bucket]) => {
        const total = bucket.decisions.length;
        const approvals = count(
          bucket.decisions,
          (d) => d.action === "approve",
        );
        const linked = bucket.joined.length;
        return Object.freeze({
          approvalTagsPercent: percent(
            count(bucket.decisions, (d) => d.hasApprovalTags),
            approvals,
          ),
          approvals,
          clientDecisionPercent: percent(
            count(bucket.joined, (d) => d.lineage.hasClientDecision),
            linked,
          ),
          consentPercent: percent(
            count(bucket.decisions, (d) => d.consentAllowed),
            total,
          ),
          contextPercent: percent(
            count(bucket.decisions, (d) => d.hasContext),
            total,
          ),
          correctionsPercent: percent(
            count(bucket.decisions, (d) => d.hasCorrections),
            total,
          ),
          decisions: total,
          drawnLabelledPercent: percent(
            count(bucket.samplesDrawn, (s) => s.labelledAt !== null),
            bucket.samplesDrawn.length,
          ),
          introducedPercent: percent(
            count(bucket.joined, (d) => d.lineage.introduced),
            linked,
          ),
          judgedPercent: percent(
            count(bucket.joined, (d) => d.lineage.judged),
            linked,
          ),
          period: periodKey(new Date(start), options.period),
          postIntroStagePercent: percent(
            count(bucket.joined, (d) => d.lineage.postIntroStage),
            linked,
          ),
          replyLabelPercent: percent(
            count(bucket.joined, (d) => d.lineage.hasReplyLabel),
            linked,
          ),
          samplesDrawn: bucket.samplesDrawn.length,
          samplesLabelled: bucket.samplesLabelled,
        });
      }),
  );
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const identifierPattern =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/iu;

/** The report prints counts only; a line with an identifier or an address is a bug. */
export function assertContentFree(lines: readonly string[]): void {
  for (const line of lines) {
    if (identifierPattern.test(line) || line.includes("@")) {
      throw new Error("The coverage report refused to print row content.");
    }
  }
}

function cell(value: number | null, suffix = ""): string {
  return value === null ? "n/a" : `${value}${suffix}`;
}

function formatTable(
  title: string,
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string[] {
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.map((row) => row[index]?.length ?? 0)),
  );
  const line = (values: readonly string[]) =>
    values
      .map((value, index) => value.padEnd(widths[index] ?? 0))
      .join("  ")
      .trimEnd();
  return [
    title,
    line(headers),
    line(widths.map((width) => "-".repeat(width))),
    ...rows.map(line),
    "",
  ];
}

export interface ReportMeta {
  readonly period: PeriodKind;
  readonly since: Date;
  readonly totalDecisions: number;
  readonly unlinked: number;
}

export function renderReport(
  rows: readonly CoverageRow[],
  meta: ReportMeta,
): string[] {
  const percentCell = (value: number | null) => cell(value, "%");
  const lines = [
    `Training-data coverage by UTC ${meta.period}, decisions since ${meta.since
      .toISOString()
      .slice(0, 10)} (local disposable stack, test data).`,
    "",
    ...formatTable(
      "Capture at decision time",
      [
        "period",
        "decisions",
        "approvals",
        "context",
        "approval tags",
        "corrections",
      ],
      rows.map((row) => [
        row.period,
        String(row.decisions),
        String(row.approvals),
        percentCell(row.contextPercent),
        percentCell(row.approvalTagsPercent),
        percentCell(row.correctionsPercent),
      ]),
    ),
    ...formatTable(
      "Joinable to the outcome (of the decisions in the period)",
      [
        "period",
        "judged",
        "client decision",
        "reply label",
        "introduced",
        "post-intro stage",
      ],
      rows.map((row) => [
        row.period,
        percentCell(row.judgedPercent),
        percentCell(row.clientDecisionPercent),
        percentCell(row.replyLabelPercent),
        percentCell(row.introducedPercent),
        percentCell(row.postIntroStagePercent),
      ]),
    ),
    ...formatTable(
      "Data-use policy and calibration samples",
      [
        "period",
        "allowed data use",
        "samples drawn",
        "samples labelled",
        "drawn and labelled",
      ],
      rows.map((row) => [
        row.period,
        percentCell(row.consentPercent),
        String(row.samplesDrawn),
        String(row.samplesLabelled),
        percentCell(row.drawnLabelledPercent),
      ]),
    ),
    `Total decisions: ${meta.totalDecisions}.`,
    "Approval tags are a share of Approvals; the other capture lines and the data-use line are a share of all Approve and Reject decisions, and the outcome lines a share of those the lineage read returned. Corrections exist only where a Member disagreed with the judge. Outcomes are attributed to the period of their decision, so recent periods read lower until the outcomes happen.",
  ];
  if (meta.unlinked > 0) {
    lines.push(
      `Warning: ${meta.unlinked} decisions had no lineage row and are left out of the outcome lines.`,
    );
  }
  if (meta.totalDecisions === 0) {
    lines.push(
      `No terminal decisions since ${meta.since.toISOString().slice(0, 10)}. Approve or reject candidates in the app, or run the browser suite after pnpm local:setup, then re-run this report.`,
    );
  }
  assertContentFree(lines);
  return lines;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export interface CliDependencies {
  readonly createClient?: () => Pick<Client, "connect" | "end" | "query">;
  readonly now?: () => Date;
  readonly write?: (text: string) => void;
}

/**
 * Reads inside one `begin read only` transaction on a repeatable-read snapshot,
 * so the decisions, their lineage and the samples describe the same moment, as
 * the migration owner role, and rolls back whatever happens.
 */
export async function runTrainingDataCoverageCli(
  arguments_: readonly string[],
  dependencies: CliDependencies = {},
): Promise<number> {
  const now = (dependencies.now ?? (() => new Date()))();
  const write = dependencies.write ?? ((text: string) => console.log(text));
  const options = parseArguments(arguments_, now);
  if ("usage" in options) {
    console.error(usageText);
    return 2;
  }
  const client =
    dependencies.createClient?.() ??
    new Client({
      connectionString: resolveLocalDatabaseConnectionUrl(),
      connectionTimeoutMillis: 2_000,
      query_timeout: 30_000,
    });
  await client.connect();
  try {
    await client.query("begin isolation level repeatable read read only");
    await client.query("set local statement_timeout = '30s'");
    await client.query("set local lock_timeout = '1s'");
    // The lineage door and the data-use helper have no grant for the local
    // owner login; their owner can execute both, and the transaction is read
    // only.
    await client.query("set local role provena_migrator");
    const decisions = await readDecisionFacts(client, options.since);
    const lineage = await readLineageFacts(client, options.since);
    const samples = await readLabelSamples(client, options.since);
    const { joined, unlinked } = joinDecisions(decisions, lineage);
    const rows = summarizeCoverage(decisions, joined, samples, options, now);
    write(
      renderReport(rows, {
        period: options.period,
        since: options.since,
        totalDecisions: decisions.length,
        unlinked,
      }).join("\n"),
    );
  } finally {
    try {
      await client.query("rollback");
    } finally {
      await client.end();
    }
  }
  return 0;
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  runTrainingDataCoverageCli(process.argv.slice(2))
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch((error: unknown) => {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? String((error as { code: unknown }).code)
          : error instanceof Error
            ? error.name
            : "unknown";
      console.error(`Training-data coverage report failed (${code}).`);
      process.exitCode = 1;
    });
}
