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
 * The primary output is the project's "Success criteria" block: every
 * criterion with its target, the measured numerator and denominator, and a
 * met / not met / not measurable marker. The per-period tables after it show
 * where the capture is thin. Each success criterion is quoted beside the code
 * that measures it (`evaluateCriteria` and the readers above it).
 *
 * The per-period tables are defined by the project's "Training-data
 * collection" goal and gaps, and by PRO-352's own list of what the report prints. Each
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
 *  - judged % ("fully versioned"): decisions whose result has a judge run
 *    (`candidate_evaluations.ai_run_id`, evaluation kind `judgement`).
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
 * Per run source (`sourcing_runs.source`, so Crust-era `crust_search` and
 * Exa-era `exa_search` runs read apart): decisions and approvals, the hidden
 * samples the completed runs retained with the same rule as criterion 5a, and
 * the judged decisions with a per-criterion correction as criterion 2b counts
 * them. A final line counts terminal decisions whose result, run, strategy
 * version, Candidacy or Role row is missing: the joins above and the lineage
 * door both drop such a decision silently.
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
  readonly hasStructuredReason: boolean;
  readonly reviewActionId: string;
  /** `sourcing_runs.source` of the run that surfaced the candidate. */
  readonly source: string;
}

export interface LineageFact {
  readonly hasClientDecision: boolean;
  readonly hasCompanyBrainVersion: boolean;
  readonly hasJudgePromptVersion: boolean;
  readonly hasReplyLabel: boolean;
  readonly hasRoleBrainVersion: boolean;
  readonly hasSnapshot: boolean;
  readonly hasStrategyVersion: boolean;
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
    has_structured_reason: boolean;
    review_action_id: string;
    source: string;
  }>(
    `select review.id::text as review_action_id,
            review.action::text as action,
            review.occurred_at as decided_at,
            review.decision_context_json is not null as has_context,
            approval.id is not null as has_approval_tags,
            coalesce(approval.id, rejection.id) is not null
              as has_structured_reason,
            exists (
              select 1
              from app.criterion_verdict_corrections correction
              where correction.review_action_id = review.id
            ) as has_corrections,
            private.company_training_use_allowed_at(
              role_row.company_id, review.occurred_at
            ) as consent_allowed,
            run.source::text as source
     from app.review_actions review
     join app.sourcing_run_results result
       on result.id = review.sourcing_run_result_id
     join app.roles role_row on role_row.id = result.role_id
     join app.sourcing_runs run on run.id = result.sourcing_run_id
     left join app.feedback_events approval
       on approval.id = review.feedback_event_id
      and approval.kind = 'cpl_approval'
      and jsonb_typeof(approval.structured_feedback_json -> 'tags') = 'array'
      and jsonb_array_length(approval.structured_feedback_json -> 'tags') >= 1
     left join app.feedback_events rejection
       on rejection.id = review.feedback_event_id
      and review.action = 'reject'
      and rejection.kind = 'cpl_rejection'
      and btrim(coalesce(rejection.reason_code, '')) <> ''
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
        hasStructuredReason: row.has_structured_reason,
        reviewActionId: row.review_action_id,
        source: row.source,
      }),
    ),
  );
}

interface LineageRow {
  has_client_decision: boolean;
  has_company_brain_version: boolean;
  has_judge_prompt_version: boolean;
  has_reply_label: boolean;
  has_role_brain_version: boolean;
  has_snapshot: boolean;
  has_strategy_version: boolean;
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
                lineage.judge_ai_run_id is not null as judged,
                lineage.judge_prompt_version_id is not null
                  as has_judge_prompt_version,
                lineage.profile_snapshot_id is not null as has_snapshot,
                lineage.strategy_version_id is not null
                  as has_strategy_version,
                lineage.strategy_role_brain_version_id is not null
                  as has_role_brain_version,
                lineage.strategy_company_brain_version_id is not null
                  as has_company_brain_version,
                lineage.submission_decision_id is not null as has_client_decision,
                lineage.reply_label is not null as has_reply_label,
                lineage.post_intro_state is not null as introduced,
                coalesce(lineage.post_intro_state in (
                  'scheduled', 'interviewing', 'offer'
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
            hasCompanyBrainVersion: row.has_company_brain_version,
            hasJudgePromptVersion: row.has_judge_prompt_version,
            hasReplyLabel: row.has_reply_label,
            hasRoleBrainVersion: row.has_role_brain_version,
            hasSnapshot: row.has_snapshot,
            hasStrategyVersion: row.has_strategy_version,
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
// Success criteria
// ---------------------------------------------------------------------------

/** "Every completed run has >=N (default 5) sampled hidden rows" (PRO-350). */
export const minimumHiddenSamples = 5;
const postIntroWindowDays = 60;
const labelWindowDays = 14;
/** Compared as text, so the terminal labels count whether or not the enum has them yet. */
const postIntroStages = [
  "scheduled",
  "interviewing",
  "offer",
  "hired",
  "offer_declined",
  "rejected_by_client",
] as const;

export type CriterionStatus = "met" | "not measurable" | "not met";

export interface Ratio {
  readonly denominator: number;
  readonly numerator: number;
}

export interface CriterionLine {
  readonly denominator: number | null;
  readonly label: string;
  readonly numerator: number;
}

export interface CriterionResult {
  readonly id: string;
  readonly lines: readonly CriterionLine[];
  /** The ratio the target is judged on, or null when nothing can be measured. */
  readonly measured: Ratio | null;
  readonly note: string | null;
  readonly status: CriterionStatus;
  readonly target: string;
  readonly title: string;
}

export interface SuccessCounts {
  readonly companies: {
    readonly active: number;
    readonly allowed: number;
    readonly denied: number;
    readonly missing: number;
    readonly unknown: number;
  };
  readonly introduced: {
    readonly due: number;
    readonly insideWindow: number;
    readonly recorded: number;
  };
  readonly labelling: { readonly due: number; readonly inTime: number };
  readonly runs: {
    readonly completed: number;
    readonly meeting: number;
    readonly short: number;
    readonly undrawn: number;
  };
  readonly submitted: {
    readonly submitted: number;
    readonly withBoth: number;
    readonly withDecision: number;
    readonly withReplyLabel: number;
  };
}

function numbersOf(
  row: Readonly<Record<string, unknown>> | undefined,
  keys: readonly string[],
): Record<string, number> {
  const values: Record<string, number> = {};
  for (const key of keys) values[key] = Number(row?.[key] ?? 0);
  return values;
}

/**
 * Criterion 3: "100% of active companies have an explicit data-use policy
 * before the first export design review." Active means `status = 'active'`
 * and not archived; explicit means the current policy
 * (`companies.current_data_use_policy_id`) is `allowed` or `denied`, so
 * `unknown` and no row at all are not explicit.
 */
async function readCompanyPolicyCounts(
  client: Pick<Client, "query">,
): Promise<SuccessCounts["companies"]> {
  const result = await client.query(
    `select count(*) as active,
            count(*) filter (where policy.training_use = 'allowed') as allowed,
            count(*) filter (where policy.training_use = 'denied') as denied,
            count(*) filter (where policy.training_use = 'unknown') as unknown,
            count(*) filter (where policy.id is null) as missing
     from app.companies company
     left join app.company_data_use_policies policy
       on policy.id = company.current_data_use_policy_id
     where company.status = 'active' and company.archived_at is null`,
  );
  const n = numbersOf(result.rows[0], [
    "active",
    "allowed",
    "denied",
    "unknown",
    "missing",
  ]);
  return Object.freeze({
    active: n.active ?? 0,
    allowed: n.allowed ?? 0,
    denied: n.denied ?? 0,
    missing: n.missing ?? 0,
    unknown: n.unknown ?? 0,
  });
}

/**
 * Criterion 4a: ">=99% of `submitted` candidacies join to a client decision
 * and reply label". The denominator is the Candidacies with a `submitted`
 * state event since the first day. The decision is the latest submission's
 * `submission_decisions` row and the label is the newest reply's
 * `current_label`, as `private.load_candidate_decision_lineage` follows them.
 */
async function readSubmittedCounts(
  client: Pick<Client, "query">,
  since: Date,
): Promise<SuccessCounts["submitted"]> {
  const result = await client.query(
    `with submitted as (
       select event.candidacy_id
       from app.candidate_state_events event
       where event.to_state::text = 'submitted'
       group by event.candidacy_id
       having min(event.occurred_at) >= $1::timestamptz
     ), joined as (
       select exists (
                select 1
                from app.submission_decisions decision
                where decision.submission_id = (
                  select latest.id
                  from app.submissions latest
                  where latest.candidacy_id = submitted.candidacy_id
                  order by latest.attempt_number desc
                  limit 1)
              ) as has_decision,
              (
                select reply.current_label
                from app.replies reply
                join app.messages message on message.id = reply.message_id
                where message.candidacy_id = submitted.candidacy_id
                order by reply.received_at desc, reply.message_id desc
                limit 1
              ) is not null as has_label
       from submitted
     )
     select count(*) as submitted,
            count(*) filter (where has_decision) as with_decision,
            count(*) filter (where has_label) as with_label,
            count(*) filter (where has_decision and has_label) as with_both
     from joined`,
    [since.toISOString()],
  );
  const n = numbersOf(result.rows[0], [
    "submitted",
    "with_decision",
    "with_label",
    "with_both",
  ]);
  return Object.freeze({
    submitted: n.submitted ?? 0,
    withBoth: n.with_both ?? 0,
    withDecision: n.with_decision ?? 0,
    withReplyLabel: n.with_label ?? 0,
  });
}

/**
 * Criterion 4b: "post-intro stage recorded for >=80% of `introduced`
 * candidacies within 60 days". The denominator is the Candidacies first
 * introduced since the first day and at least 60 days before the as-of time;
 * the ones still inside their window are counted apart and left out. The
 * numerator has a later state event in scheduled, interviewing, offer, hired,
 * offer_declined or rejected_by_client within 60 days of the introduction.
 */
async function readIntroducedCounts(
  client: Pick<Client, "query">,
  since: Date,
  asOf: Date,
): Promise<SuccessCounts["introduced"]> {
  const result = await client.query(
    `with introduced as (
       select event.candidacy_id, min(event.occurred_at) as introduced_at
       from app.candidate_state_events event
       where event.to_state::text = 'introduced'
       group by event.candidacy_id
       having min(event.occurred_at) >= $1::timestamptz
     )
     select count(*) filter (
              where introduced_at <= $2::timestamptz - make_interval(days => $4::int)
            ) as due,
            count(*) filter (
              where introduced_at > $2::timestamptz - make_interval(days => $4::int)
            ) as inside_window,
            count(*) filter (
              where introduced_at <= $2::timestamptz - make_interval(days => $4::int)
                and exists (
                  select 1
                  from app.candidate_state_events later
                  where later.candidacy_id = introduced.candidacy_id
                    and later.occurred_at > introduced.introduced_at
                    and later.occurred_at
                      <= introduced.introduced_at + make_interval(days => $4::int)
                    and later.to_state::text = any ($3::text[]))
            ) as recorded
     from introduced`,
    [
      since.toISOString(),
      asOf.toISOString(),
      [...postIntroStages],
      postIntroWindowDays,
    ],
  );
  const n = numbersOf(result.rows[0], ["due", "inside_window", "recorded"]);
  return Object.freeze({
    due: n.due ?? 0,
    insideWindow: n.inside_window ?? 0,
    recorded: n.recorded ?? 0,
  });
}

/**
 * Criterion 5a: "Every completed run has >=N (default 5) sampled hidden rows
 * retained under the agreed window". A completed run is drawn when
 * `label_samples_drawn_at` is set; it meets the target with at least N
 * `hidden_random` samples whose `retain_until` is after the as-of time.
 * Runs not yet drawn are counted apart: the draw is an hourly job.
 */
async function readRunSampleCounts(
  client: Pick<Client, "query">,
  since: Date,
  asOf: Date,
): Promise<SuccessCounts["runs"]> {
  const result = await client.query(
    `select count(*) as completed,
            count(*) filter (where run.label_samples_drawn_at is null) as undrawn,
            count(*) filter (
              where run.label_samples_drawn_at is not null and retained.count >= $3::int
            ) as meeting,
            count(*) filter (
              where run.label_samples_drawn_at is not null and retained.count < $3::int
            ) as short
     from app.sourcing_runs run
     cross join lateral (
       select count(*) as count
       from app.sourcing_label_samples sample
       where sample.sourcing_run_id = run.id
         and sample.sample_kind = 'hidden_random'
         and sample.retain_until > $2::timestamptz
     ) retained
     where run.status = 'completed' and run.completed_at >= $1::timestamptz`,
    [since.toISOString(), asOf.toISOString(), minimumHiddenSamples],
  );
  const n = numbersOf(result.rows[0], [
    "completed",
    "undrawn",
    "meeting",
    "short",
  ]);
  return Object.freeze({
    completed: n.completed ?? 0,
    meeting: n.meeting ?? 0,
    short: n.short ?? 0,
    undrawn: n.undrawn ?? 0,
  });
}

/**
 * Criterion 5b: ">=50% labelled within 14 days". The denominator is the
 * samples drawn since the first day and at least 14 days before the as-of
 * time; the numerator has `labelled_at <= drawn_at + 14 days`.
 */
async function readLabellingCounts(
  client: Pick<Client, "query">,
  since: Date,
  asOf: Date,
): Promise<SuccessCounts["labelling"]> {
  const result = await client.query(
    `select count(*) filter (
              where sample.drawn_at <= $2::timestamptz - make_interval(days => $3::int)
            ) as due,
            count(*) filter (
              where sample.drawn_at <= $2::timestamptz - make_interval(days => $3::int)
                and sample.labelled_at is not null
                and sample.labelled_at <= sample.drawn_at + make_interval(days => $3::int)
            ) as in_time
     from app.sourcing_label_samples sample
     where sample.drawn_at >= $1::timestamptz`,
    [since.toISOString(), asOf.toISOString(), labelWindowDays],
  );
  const n = numbersOf(result.rows[0], ["due", "in_time"]);
  return Object.freeze({ due: n.due ?? 0, inTime: n.in_time ?? 0 });
}

export async function readSuccessCounts(
  client: Pick<Client, "query">,
  since: Date,
  asOf: Date,
): Promise<SuccessCounts> {
  return Object.freeze({
    companies: await readCompanyPolicyCounts(client),
    introduced: await readIntroducedCounts(client, since, asOf),
    labelling: await readLabellingCounts(client, since, asOf),
    runs: await readRunSampleCounts(client, since, asOf),
    submitted: await readSubmittedCounts(client, since),
  });
}

export interface SourceRunCounts {
  readonly completed: number;
  /** Hidden-random samples retained past the as-of time by completed runs. */
  readonly hiddenSamples: number;
  readonly meeting: number;
  readonly short: number;
  readonly source: string;
  readonly undrawn: number;
}

/**
 * Criterion 5a's run counts and the hidden samples behind them, per run
 * source: the same drawn, retained and threshold rules, grouped by
 * `sourcing_runs.source`.
 */
export async function readSourceRunCounts(
  client: Pick<Client, "query">,
  since: Date,
  asOf: Date,
): Promise<readonly SourceRunCounts[]> {
  const result = await client.query<Record<string, unknown>>(
    `select run.source::text as source,
            count(*) as completed,
            count(*) filter (where run.label_samples_drawn_at is null) as undrawn,
            count(*) filter (
              where run.label_samples_drawn_at is not null and retained.count >= $3::int
            ) as meeting,
            count(*) filter (
              where run.label_samples_drawn_at is not null and retained.count < $3::int
            ) as short,
            coalesce(sum(retained.count), 0) as hidden_samples
     from app.sourcing_runs run
     cross join lateral (
       select count(*) as count
       from app.sourcing_label_samples sample
       where sample.sourcing_run_id = run.id
         and sample.sample_kind = 'hidden_random'
         and sample.retain_until > $2::timestamptz
     ) retained
     where run.status = 'completed' and run.completed_at >= $1::timestamptz
     group by run.source
     order by run.source::text`,
    [since.toISOString(), asOf.toISOString(), minimumHiddenSamples],
  );
  return Object.freeze(
    result.rows.map((row) => {
      const n = numbersOf(row, [
        "completed",
        "hidden_samples",
        "meeting",
        "short",
        "undrawn",
      ]);
      return Object.freeze({
        completed: n.completed ?? 0,
        hiddenSamples: n.hidden_samples ?? 0,
        meeting: n.meeting ?? 0,
        short: n.short ?? 0,
        source: String(row.source),
        undrawn: n.undrawn ?? 0,
      });
    }),
  );
}

/**
 * Terminal decisions since `since` whose chain to a result, Role, run,
 * strategy version and Candidacy is not whole. Every other read in this report
 * joins those tables inner, so such a decision would be missing from all of it.
 */
export async function readRootIncompleteCount(
  client: Pick<Client, "query">,
  since: Date,
): Promise<number> {
  const result = await client.query(
    `select count(*) as incomplete
     from app.review_actions review
     left join app.sourcing_run_results result
       on result.id = review.sourcing_run_result_id
      and result.candidacy_id = review.candidacy_id
     left join app.roles role_row on role_row.id = result.role_id
     left join app.sourcing_runs run on run.id = result.sourcing_run_id
     left join app.strategy_versions strategy_version
       on strategy_version.id = result.strategy_version_id
     left join app.candidacies candidacy on candidacy.id = review.candidacy_id
     where review.action in ('approve', 'reject')
       and review.occurred_at >= $1::timestamptz
       and (result.id is null or role_row.id is null or run.id is null
         or strategy_version.id is null or candidacy.id is null)`,
    [since.toISOString()],
  );
  return numbersOf(result.rows[0], ["incomplete"]).incomplete ?? 0;
}

export interface SourceCoverage {
  readonly approvals: number;
  readonly correctedJudgedDecisions: number;
  readonly decisions: number;
  readonly hiddenSamples: number;
  readonly judgedDecisions: number;
  readonly runs: Omit<SourceRunCounts, "hiddenSamples" | "source">;
  readonly source: string;
}

/**
 * One entry per run source seen in a decision or a completed run, sorted by
 * name. Judged decisions are those the lineage door returned with a judge run,
 * as in criterion 2b.
 */
export function summarizeSources(
  decisions: readonly DecisionFact[],
  joined: readonly JoinedDecision[],
  runCounts: readonly SourceRunCounts[],
): readonly SourceCoverage[] {
  const sources = [
    ...new Set([
      ...decisions.map((entry) => entry.source),
      ...runCounts.map((entry) => entry.source),
    ]),
  ].sort();
  return Object.freeze(
    sources.map((source) => {
      const own = decisions.filter((entry) => entry.source === source);
      const judged = joined.filter(
        (entry) => entry.source === source && entry.lineage.judged,
      );
      const runs = runCounts.find((entry) => entry.source === source);
      return Object.freeze({
        approvals: count(own, (entry) => entry.action === "approve"),
        correctedJudgedDecisions: count(
          judged,
          (entry) => entry.hasCorrections,
        ),
        decisions: own.length,
        hiddenSamples: runs?.hiddenSamples ?? 0,
        judgedDecisions: judged.length,
        runs: Object.freeze({
          completed: runs?.completed ?? 0,
          meeting: runs?.meeting ?? 0,
          short: runs?.short ?? 0,
          undrawn: runs?.undrawn ?? 0,
        }),
        source,
      });
    }),
  );
}

/**
 * Met when the measured share reaches the target; not measurable when there is
 * nothing to divide by. Integer arithmetic, so 99% is never rounded up from
 * 98.6%.
 */
export function criterionStatus(
  measured: Ratio | null,
  minimumPercent: number,
): CriterionStatus {
  if (measured === null || measured.denominator === 0) return "not measurable";
  return measured.numerator * 100 >= minimumPercent * measured.denominator
    ? "met"
    : "not met";
}

function criterion(
  id: string,
  title: string,
  minimumPercent: number,
  measured: Ratio | null,
  lines: readonly CriterionLine[],
  note: string | null = null,
): CriterionResult {
  return Object.freeze({
    id,
    lines: Object.freeze(lines),
    measured,
    note,
    status: criterionStatus(measured, minimumPercent),
    target: `${minimumPercent === 100 ? "" : ">="}${minimumPercent}%`,
    title,
  });
}

function line(
  label: string,
  numerator: number,
  denominator: number | null = null,
): CriterionLine {
  return Object.freeze({ denominator, label, numerator });
}

/**
 * Every success criterion, in the project's order, with its target and the
 * numbers behind the marker. The window is "new": decisions, candidacies and
 * runs since the first day.
 *
 * 1. "100% of new `review_actions` carry `decision_context_json` and a
 *    resolvable snapshot -> strategy version -> Role/Company Brain version ->
 *    judge run/prompt version chain." The chain is resolvable when the result
 *    has its profile snapshot, the strategy version has its Role and Company
 *    Brain versions, and, for a decision on a judged row only, the judge run
 *    has a prompt version: the judge link does not apply to an unjudged row.
 *    A decision the lineage door did not return counts as unresolvable.
 * 2a. "100% of new approvals and rejections carry a structured reason (both
 *    mandatory, via the decision dialog)". An approval carries a
 *    `cpl_approval` feedback event with at least one tag, a rejection a
 *    `cpl_rejection` event with a reason code, each linked through
 *    `review_actions.feedback_event_id`.
 * 2b. ">=10% of decisions on judged rows carry a per-criterion correction".
 *    Judged rows have a judge run; a correction is a
 *    `criterion_verdict_corrections` row for the decision.
 */
export function evaluateCriteria(
  decisions: readonly DecisionFact[],
  joined: readonly JoinedDecision[],
  counts: SuccessCounts,
): readonly CriterionResult[] {
  const lineageOf = new Map(
    joined.map((entry) => [entry.reviewActionId, entry.lineage]),
  );
  const total = decisions.length;
  const withContext = count(decisions, (d) => d.hasContext);
  const stored = (d: DecisionFact) => lineageOf.get(d.reviewActionId);
  const withLineage = (predicate: (fact: LineageFact) => boolean) =>
    count(decisions, (d) => {
      const lineage = stored(d);
      return lineage !== undefined && predicate(lineage);
    });
  const judgedDecisions = joined.filter((entry) => entry.lineage.judged);
  const judgePrompts = count(
    judgedDecisions,
    (entry) => entry.lineage.hasJudgePromptVersion,
  );
  const complete = count(decisions, (d) => {
    const lineage = stored(d);
    return (
      d.hasContext &&
      lineage !== undefined &&
      lineage.hasSnapshot &&
      lineage.hasStrategyVersion &&
      lineage.hasRoleBrainVersion &&
      lineage.hasCompanyBrainVersion &&
      (!lineage.judged || lineage.hasJudgePromptVersion)
    );
  });
  const approvals = decisions.filter((d) => d.action === "approve");
  const rejections = decisions.filter((d) => d.action === "reject");
  const withReason = (items: readonly DecisionFact[]) =>
    count(items, (d) => d.hasStructuredReason);
  const corrected = count(judgedDecisions, (entry) => entry.hasCorrections);
  const { companies, submitted, introduced, runs, labelling } = counts;
  const explicit = companies.allowed + companies.denied;
  const drawn = runs.meeting + runs.short;
  return Object.freeze([
    criterion(
      "1",
      "New decisions carry their decision context and a resolvable chain",
      100,
      { denominator: total, numerator: complete },
      [
        line("decision context stored", withContext, total),
        line(
          "profile snapshot and strategy version resolve",
          withLineage((fact) => fact.hasSnapshot && fact.hasStrategyVersion),
          total,
        ),
        line(
          "Role Brain version of the strategy version",
          withLineage((fact) => fact.hasRoleBrainVersion),
          total,
        ),
        line(
          "Company Brain version of the strategy version",
          withLineage((fact) => fact.hasCompanyBrainVersion),
          total,
        ),
        line(
          "judge run has a prompt version (judged decisions only)",
          judgePrompts,
          judgedDecisions.length,
        ),
        line("context and complete chain together", complete, total),
      ],
      "A Company with no Company Brain version has no link to resolve there, so its decisions count as unresolved.",
    ),
    criterion(
      "2a",
      "New approvals and rejections carry a structured reason",
      100,
      { denominator: total, numerator: withReason(decisions) },
      [
        line(
          "approvals with approval tags",
          withReason(approvals),
          approvals.length,
        ),
        line(
          "rejections with a reject reason",
          withReason(rejections),
          rejections.length,
        ),
        line("approvals and rejections together", withReason(decisions), total),
      ],
    ),
    criterion(
      "2b",
      "Decisions on judged rows carry a per-criterion correction",
      10,
      { denominator: judgedDecisions.length, numerator: corrected },
      [
        line(
          "decisions on judged rows with a correction",
          corrected,
          judgedDecisions.length,
        ),
        line(
          "decisions with no judge run (excluded)",
          joined.length - judgedDecisions.length,
        ),
      ],
      "A correction exists only where a Member disagreed with the judge.",
    ),
    criterion(
      "3",
      "Active companies have an explicit data-use policy",
      100,
      { denominator: companies.active, numerator: explicit },
      [
        line(
          "active companies with an allowed or denied policy",
          explicit,
          companies.active,
        ),
        line("allowed", companies.allowed),
        line("denied", companies.denied),
        line("unknown", companies.unknown),
        line("no policy row", companies.missing),
      ],
      "Measured now, not at a decision's time.",
    ),
    criterion(
      "4a",
      "Submitted candidacies join to a client decision and a reply label",
      99,
      { denominator: submitted.submitted, numerator: submitted.withBoth },
      [
        line(
          "with a client decision",
          submitted.withDecision,
          submitted.submitted,
        ),
        line(
          "with a reply label",
          submitted.withReplyLabel,
          submitted.submitted,
        ),
        line("with both", submitted.withBoth, submitted.submitted),
      ],
    ),
    criterion(
      "4b",
      `Introduced candidacies have a post-introduction stage within ${postIntroWindowDays} days`,
      80,
      { denominator: introduced.due, numerator: introduced.recorded },
      [
        line(
          `stage recorded within ${postIntroWindowDays} days`,
          introduced.recorded,
          introduced.due,
        ),
        line(
          `still inside their ${postIntroWindowDays}-day window (excluded)`,
          introduced.insideWindow,
        ),
      ],
    ),
    criterion(
      "5a",
      `Every drawn completed run keeps at least ${minimumHiddenSamples} hidden samples`,
      100,
      { denominator: drawn, numerator: runs.meeting },
      [
        line(
          `drawn runs with ${minimumHiddenSamples} or more retained`,
          runs.meeting,
          drawn,
        ),
        line(`drawn runs with fewer than ${minimumHiddenSamples}`, runs.short),
        line("completed runs not yet drawn", runs.undrawn),
        line("completed runs", runs.completed),
      ],
    ),
    criterion(
      "5b",
      `Samples are labelled within ${labelWindowDays} days`,
      50,
      { denominator: labelling.due, numerator: labelling.inTime },
      [
        line(
          `labelled within ${labelWindowDays} days of the draw`,
          labelling.inTime,
          labelling.due,
        ),
      ],
      `Only samples drawn at least ${labelWindowDays} days ago count.`,
    ),
    Object.freeze({
      id: "6",
      lines: Object.freeze([]),
      measured: null,
      note: "Export not built yet, so there is no dry run to measure.",
      status: "not measurable" as const,
      target: "0 hits, reproducible checksum",
      title:
        "Export dry run finds no personal data and a reproducible manifest",
    }),
  ]);
}

function ratioCell(numerator: number, denominator: number | null): string {
  if (denominator === null) return String(numerator);
  const share = percent(numerator, denominator);
  return `${numerator} / ${denominator} (${share === null ? "n/a" : `${share}%`})`;
}

export function renderCriteria(
  criteria: readonly CriterionResult[],
  asOf: Date,
  since: Date,
): string[] {
  const lines = [
    `Success criteria as of ${asOf.toISOString().slice(0, 16)}Z; new decisions, candidacies and runs since ${since.toISOString().slice(0, 10)}.`,
    "",
  ];
  for (const result of criteria) {
    lines.push(
      `[${result.status}] ${result.id}. ${result.title}`,
      `    target ${result.target}; measured ${
        result.measured === null
          ? "n/a"
          : ratioCell(result.measured.numerator, result.measured.denominator)
      }`,
    );
    for (const item of result.lines) {
      lines.push(
        `      ${item.label}: ${ratioCell(item.numerator, item.denominator)}`,
      );
    }
    if (result.note !== null) lines.push(`    ${result.note}`);
  }
  lines.push("");
  return lines;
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
  readonly asOf: Date;
  readonly criteria: readonly CriterionResult[];
  readonly period: PeriodKind;
  readonly rootIncomplete: number;
  readonly since: Date;
  readonly sources: readonly SourceCoverage[];
  readonly totalDecisions: number;
  readonly unlinked: number;
}

export function renderSources(
  sources: readonly SourceCoverage[],
  rootIncomplete: number,
): string[] {
  const lines = ["Coverage by run source (sourcing_runs.source)", ""];
  for (const entry of sources) {
    const drawn = entry.runs.meeting + entry.runs.short;
    lines.push(
      `Source ${entry.source}`,
      `  decisions: ${entry.decisions} (approvals ${entry.approvals})`,
      `  completed runs: ${entry.runs.completed}; drawn ${drawn}; with at least ${minimumHiddenSamples} hidden samples ${entry.runs.meeting}; not yet drawn ${entry.runs.undrawn}`,
      `  hidden samples retained: ${entry.hiddenSamples}`,
      `  judged decisions: ${entry.judgedDecisions}; with a per-criterion correction: ${ratioCell(entry.correctedJudgedDecisions, entry.judgedDecisions)}`,
      "",
    );
  }
  if (sources.length === 0) lines.push("No run sources in this window.", "");
  lines.push(
    `Root completeness: ${rootIncomplete} terminal decisions without a whole result, run, strategy version, Candidacy and Role chain.${
      rootIncomplete > 0
        ? " The export dry run stops on this; the joins above cannot show these decisions."
        : ""
    }`,
    "",
  );
  return lines;
}

export function renderReport(
  rows: readonly CoverageRow[],
  meta: ReportMeta,
): string[] {
  const percentCell = (value: number | null) => cell(value, "%");
  const lines = [
    ...renderCriteria(meta.criteria, meta.asOf, meta.since),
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
    ...renderSources(meta.sources, meta.rootIncomplete),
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
    const counts = await readSuccessCounts(client, options.since, now);
    const sourceRuns = await readSourceRunCounts(client, options.since, now);
    const rootIncomplete = await readRootIncompleteCount(client, options.since);
    const { joined, unlinked } = joinDecisions(decisions, lineage);
    const rows = summarizeCoverage(decisions, joined, samples, options, now);
    write(
      renderReport(rows, {
        asOf: now,
        criteria: evaluateCriteria(decisions, joined, counts),
        period: options.period,
        rootIncomplete,
        since: options.since,
        sources: summarizeSources(decisions, joined, sourceRuns),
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
