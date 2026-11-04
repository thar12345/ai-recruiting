import type { Client, QueryResult, QueryResultRow } from "pg";

import type {
  TrainingDatasetClassifiedTable,
  TrainingDatasetColumnClassification,
} from "./classification.js";

/**
 * Point-in-time selection for the training dataset export (PRO-353 design §6).
 *
 * Every query runs inside the caller's repeatable-read snapshot as
 * `provena_dataset_reader` and selects exactly the classified columns of its
 * table, so a column the reader may not read fails the export rather than
 * being skipped. Columns the export needs only to select, bound or consent a
 * row are added under a `selection_` alias, which no writer reads. Nothing
 * after `as_of` is read: roots are bounded by both decision instants and every
 * dependent row by its own instant.
 */

export type TrainingDatasetQueryClient = Pick<Client, "query">;
export type TrainingDatasetSourceRow = Readonly<Record<string, unknown>>;

/** The tables a release reads, keyed by `app.<table>`. */
export interface TrainingDatasetSource {
  /** Decisions the root query selected, before consent. */
  readonly decisions: readonly TrainingDatasetSourceRow[];
  /** Decisions made by `as_of` but recorded after it; never exported. */
  readonly lateDecisionIds: readonly string[];
  /**
   * Terminal decisions by `as_of` the root query cannot reach because a result,
   * run, strategy version, Candidacy or Role row is missing or mismatched.
   * The inner joins of the root query and the lineage door drop such a
   * decision from both sides, so parity cannot show it.
   */
  readonly rootIncompleteDecisions: number;
  readonly tables: Readonly<
    Record<string, readonly TrainingDatasetSourceRow[]>
  >;
}

/** SQL casts for classified columns whose driver value would be lossy. */
const columnCasts: Readonly<Record<string, string>> = Object.freeze({
  // A date column parses to local midnight; its text is the stored day.
  "app.sourcing_runs.pool_as_of_date": "text",
});

const decisionActions =
  "('approve'::app.review_action, 'reject'::app.review_action)";
const consentHelper = "private.company_training_use_allowed_at";

export function classifiedTable(
  classification: TrainingDatasetColumnClassification,
  name: string,
): TrainingDatasetClassifiedTable {
  const table = classification.tables.find((entry) => entry.name === name);
  if (table === undefined) {
    throw new Error("The training dataset classification lacks a table.");
  }
  return table;
}

/** `alias.column, …` for every classified column of `table`. */
export function classifiedSelectList(
  table: TrainingDatasetClassifiedTable,
  alias: string,
): string {
  return table.columns
    .map(({ name }) => {
      const cast = columnCasts[`${table.name}.${name}`];
      return cast === undefined
        ? `${alias}.${name}`
        : `${alias}.${name}::${cast} as ${name}`;
    })
    .join(", ");
}

/** A query's first line names it, so logs and test fakes can tell them apart. */
function named(name: string, text: string): string {
  return `-- training_dataset:${name}\n${text}`;
}

export function trainingDatasetQueryName(text: string): string | null {
  return /^-- training_dataset:([a-z_]+)\n/u.exec(text)?.[1] ?? null;
}

const decisionJoins = `
  from app.review_actions as review
  join app.sourcing_run_results as result
    on result.id = review.sourcing_run_result_id
    and result.candidacy_id = review.candidacy_id
  join app.roles as role_row on role_row.id = result.role_id
  join app.sourcing_runs as run on run.id = result.sourcing_run_id
  join app.strategy_versions as strategy_version
    on strategy_version.id = result.strategy_version_id
  join app.candidacies as candidacy on candidacy.id = review.candidacy_id`;

/**
 * The root set: terminal decisions made and recorded by `$1`, joined exactly
 * as `private.load_candidate_decision_lineage` joins them, with the Company's
 * consent at the decision instant and at the snapshot (legal decision Q1).
 */
export function decisionRootsSql(
  classification: TrainingDatasetColumnClassification,
): string {
  return named(
    "decisions",
    `select ${classifiedSelectList(classifiedTable(classification, "app.review_actions"), "review")},
  result.role_id as selection_role_id,
  result.person_id as selection_person_id,
  role_row.company_id as selection_company_id,
  ${consentHelper}(role_row.company_id, review.occurred_at)
    as selection_consent_allowed,
  ${consentHelper}(role_row.company_id, pg_catalog.now())
    as selection_consent_at_snapshot${decisionJoins}
where review.action in ${decisionActions}
  and review.occurred_at <= $1::timestamptz
  and review.recorded_at <= $1::timestamptz
order by review.id`,
  );
}

export const lateDecisionsSql = named(
  "late_decisions",
  `select review.id::text as id${decisionJoins}
where review.action in ${decisionActions}
  and review.occurred_at <= $1::timestamptz
  and review.recorded_at > $1::timestamptz
order by review.id`,
);

/**
 * The probe for what `decisionJoins` silently drops: every terminal decision
 * made and recorded by `$1` whose chain to a result, Role, run, strategy
 * version and Candidacy is not whole. The foreign keys make a break
 * unreachable in a healthy database, so any count is a defect to stop on.
 */
export const rootCompletenessSql = named(
  "root_completeness",
  `select pg_catalog.count(*)::integer as incomplete
from app.review_actions as review
left join app.sourcing_run_results as result
  on result.id = review.sourcing_run_result_id
  and result.candidacy_id = review.candidacy_id
left join app.roles as role_row on role_row.id = result.role_id
left join app.sourcing_runs as run on run.id = result.sourcing_run_id
left join app.strategy_versions as strategy_version
  on strategy_version.id = result.strategy_version_id
left join app.candidacies as candidacy on candidacy.id = review.candidacy_id
where review.action in ${decisionActions}
  and review.occurred_at <= $1::timestamptz
  and review.recorded_at <= $1::timestamptz
  and (result.id is null or role_row.id is null or run.id is null
    or strategy_version.id is null or candidacy.id is null)`,
);

export const snapshotInstantSql = named(
  "snapshot",
  "select pg_catalog.now() as snapshot_at",
);

interface DependentQuery {
  readonly bounded: string | null;
  readonly extra?: string;
  readonly from?: string;
  readonly key: string;
  readonly name: string;
  readonly table: string;
}

/**
 * Dependent rows by identifier. `key` is the filtered column; `bounded` the
 * instant column bounded by `as_of`; `extra` adds selection-only columns.
 */
const dependentQueries: readonly DependentQuery[] = Object.freeze([
  {
    bounded: "created_at",
    key: "id",
    name: "results",
    table: "app.sourcing_run_results",
  },
  {
    bounded: "surfaced_at",
    key: "id",
    name: "candidacies",
    table: "app.candidacies",
  },
  {
    bounded: "created_at",
    key: "sourcing_run_result_id",
    name: "evaluations",
    table: "app.candidate_evaluations",
  },
  {
    bounded: "created_at",
    key: "id",
    name: "judge_runs",
    table: "app.ai_runs",
  },
  {
    bounded: null,
    key: "id",
    name: "prompt_versions",
    table: "app.ai_prompt_versions",
  },
  {
    bounded: null,
    key: "ai_run_id",
    name: "judge_run_sources",
    table: "app.ai_run_sources",
  },
  {
    bounded: "created_at",
    key: "candidate_evaluation_id",
    name: "criterion_evaluations",
    table: "app.criterion_evaluations",
  },
  {
    bounded: "occurred_at",
    key: "review_action_id",
    name: "criterion_corrections",
    table: "app.criterion_verdict_corrections",
  },
  {
    bounded: "created_at",
    key: "id",
    name: "runs",
    table: "app.sourcing_runs",
  },
  {
    bounded: "created_at",
    key: "id",
    name: "strategy_versions",
    table: "app.strategy_versions",
  },
  {
    bounded: null,
    key: "strategy_version_id",
    name: "strategy_criteria",
    table: "app.strategy_criteria",
  },
  {
    bounded: "observed_at",
    key: "id",
    name: "profiles",
    table: "app.person_profile_snapshots",
  },
  { bounded: "created_at", key: "id", name: "roles", table: "app.roles" },
  {
    bounded: "created_at",
    key: "id",
    name: "companies",
    table: "app.companies",
  },
  {
    bounded: "created_at",
    key: "id",
    name: "role_brain_versions",
    table: "app.role_brain_versions",
  },
  {
    bounded: "created_at",
    key: "id",
    name: "company_brain_versions",
    table: "app.company_brain_versions",
  },
  {
    bounded: "occurred_at",
    extra: `${consentHelper}(t.company_id, t.occurred_at) as selection_consent_allowed`,
    key: "candidacy_id",
    name: "state_events",
    table: "app.candidate_state_events",
  },
  {
    bounded: "post_requested_at",
    extra: `${consentHelper}(t.company_id, t.post_requested_at) as selection_consent_allowed`,
    key: "candidacy_id",
    name: "submissions",
    table: "app.submissions",
  },
  {
    bounded: "occurred_at",
    extra: `${consentHelper}(submission.company_id, t.occurred_at) as selection_consent_allowed`,
    from: "join app.submissions as submission on submission.id = t.submission_id",
    key: "submission_id",
    name: "client_decisions",
    table: "app.submission_decisions",
  },
  {
    bounded: "occurred_at",
    extra: `${consentHelper}(submission.company_id, t.occurred_at) as selection_consent_allowed`,
    from: "join app.submissions as submission on submission.id = t.submission_id",
    key: "submission_id",
    name: "client_decision_corrections",
    table: "app.submission_decision_corrections",
  },
  {
    bounded: "occurred_at",
    extra: `${consentHelper}(role_row.company_id, t.occurred_at) as selection_consent_allowed`,
    from: `join app.messages as message on message.id = t.reply_message_id
  join app.candidacies as candidacy on candidacy.id = message.candidacy_id
  join app.roles as role_row on role_row.id = candidacy.role_id`,
    key: "reply_message_id",
    name: "reply_label_events",
    table: "app.reply_label_events",
  },
  {
    bounded: "occurred_at",
    extra: `${consentHelper}(role_row.company_id, t.occurred_at) as selection_consent_allowed`,
    from: `join app.sourcing_label_samples as sample on sample.id = t.sample_id
  join app.roles as role_row on role_row.id = sample.role_id`,
    key: "sample_id",
    name: "labels",
    table: "app.sourcing_sample_labels",
  },
] as const);

export interface TrainingDatasetQuery {
  readonly text: string;
  readonly values: readonly unknown[];
}

/** Rows of one dependent table whose `key` is one of `ids`, bounded by `asOf`. */
export function dependentRowsQuery(
  classification: TrainingDatasetColumnClassification,
  name: string,
  ids: readonly string[],
  asOf: Date,
): TrainingDatasetQuery {
  const query = dependentQueries.find((entry) => entry.name === name);
  if (query === undefined) throw new Error("Unknown training dataset query.");
  const table = classifiedTable(classification, query.table);
  const extra = query.extra === undefined ? "" : `,\n  ${query.extra}`;
  const join = query.from === undefined ? "" : `\n  ${query.from}`;
  const bound =
    query.bounded === null
      ? ""
      : `\n  and t.${query.bounded} <= $2::timestamptz`;
  return Object.freeze({
    text: named(
      name,
      `select ${classifiedSelectList(table, "t")}${extra}
from ${table.name} as t${join}
where t.${query.key} = any($1::uuid[])${bound}`,
    ),
    values: Object.freeze(
      query.bounded === null ? [ids] : [ids, asOf.toISOString()],
    ),
  });
}

/** Feedback on a decision and every later feedback on its Candidacy. */
export function feedbackSql(
  classification: TrainingDatasetColumnClassification,
): string {
  return named(
    "feedback",
    `select ${classifiedSelectList(classifiedTable(classification, "app.feedback_events"), "t")},
  ${consentHelper}(t.company_id, t.occurred_at) as selection_consent_allowed
from app.feedback_events as t
where (t.id = any($1::uuid[]) or t.candidacy_id = any($2::uuid[]))
  and t.occurred_at <= $3::timestamptz`,
  );
}

/** A reply's message identifiers joined to its labels, one row per reply. */
export function replyLabelsSql(
  classification: TrainingDatasetColumnClassification,
): string {
  return named(
    "reply_labels",
    `select ${classifiedSelectList(classifiedTable(classification, "app.messages"), "message")},
  ${classifiedSelectList(classifiedTable(classification, "app.replies"), "reply")},
  ${consentHelper}(role_row.company_id, reply.received_at)
    as selection_consent_allowed
from app.messages as message
join app.replies as reply on reply.message_id = message.id
join app.candidacies as candidacy on candidacy.id = message.candidacy_id
join app.roles as role_row on role_row.id = candidacy.role_id
where message.candidacy_id = any($1::uuid[])
  and reply.received_at <= $2::timestamptz`,
  );
}

/**
 * Calibration samples drawn by `as_of`, with their Company's consent at the
 * draw and at the snapshot. Samples are selected on their own, not through
 * decisions, because the hold-out removes their pairs from every split.
 */
export function calibrationSamplesSql(
  classification: TrainingDatasetColumnClassification,
): string {
  return named(
    "samples",
    `select ${classifiedSelectList(classifiedTable(classification, "app.sourcing_label_samples"), "t")},
  role_row.company_id as selection_company_id,
  ${consentHelper}(role_row.company_id, t.drawn_at)
    as selection_consent_allowed,
  ${consentHelper}(role_row.company_id, pg_catalog.now())
    as selection_consent_at_snapshot
from app.sourcing_label_samples as t
join app.roles as role_row on role_row.id = t.role_id
where t.drawn_at <= $1::timestamptz
order by t.id`,
  );
}

function stringValue(row: TrainingDatasetSourceRow, column: string): string {
  const value = row[column];
  if (typeof value !== "string") {
    throw new Error("The training dataset selection returned a malformed row.");
  }
  return value;
}

function optionalString(
  row: TrainingDatasetSourceRow,
  column: string,
): string | null {
  const value = row[column];
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") {
    throw new Error("The training dataset selection returned a malformed row.");
  }
  return value;
}

function unique(values: Iterable<string | null>): string[] {
  return [...new Set([...values].filter((value) => value !== null))].sort();
}

async function rows(
  client: TrainingDatasetQueryClient,
  text: string,
  values: readonly unknown[],
): Promise<readonly TrainingDatasetSourceRow[]> {
  const result = await client.query<QueryResultRow>(text, [...values]);
  return Object.freeze(result.rows.map((row) => Object.freeze({ ...row })));
}

/**
 * Reads the snapshot's decisions and every row a release could write for
 * `decisionIds` (the decisions consent admits) and for the calibration
 * samples. Pure filtering (consent, hold-out, splits) happens afterwards.
 */
export async function readTrainingDatasetSource(
  client: TrainingDatasetQueryClient,
  classification: TrainingDatasetColumnClassification,
  asOf: Date,
  admit: (decisions: readonly TrainingDatasetSourceRow[]) => readonly string[],
): Promise<TrainingDatasetSource> {
  const asOfText = asOf.toISOString();
  const decisions = await rows(client, decisionRootsSql(classification), [
    asOfText,
  ]);
  const lateDecisionIds = (
    await rows(client, lateDecisionsSql, [asOfText])
  ).map((row) => stringValue(row, "id"));
  const probe = await client.query<{ incomplete: unknown }>(
    rootCompletenessSql,
    [asOfText],
  );
  const incomplete = probe.rows[0]?.incomplete;
  if (
    probe.rows.length !== 1 ||
    typeof incomplete !== "number" ||
    !Number.isSafeInteger(incomplete) ||
    incomplete < 0
  ) {
    throw new Error("The training dataset selection returned a malformed row.");
  }
  const admitted = new Set(admit(decisions));
  const selected = decisions.filter((row) =>
    admitted.has(stringValue(row, "id")),
  );
  const dependent = (name: string, ids: readonly string[]) =>
    ids.length === 0
      ? Promise.resolve(
          Object.freeze([]) as readonly TrainingDatasetSourceRow[],
        )
      : (() => {
          const query = dependentRowsQuery(classification, name, ids, asOf);
          return rows(client, query.text, query.values);
        })();

  const samples = await rows(client, calibrationSamplesSql(classification), [
    asOfText,
  ]);
  const labels = await dependent(
    "labels",
    unique(samples.map((row) => stringValue(row, "id"))),
  );
  const candidacyIds = unique(
    selected.map((row) => stringValue(row, "candidacy_id")),
  );
  const results = await dependent(
    "results",
    unique(selected.map((row) => stringValue(row, "sourcing_run_result_id"))),
  );
  const candidacies = await dependent("candidacies", candidacyIds);
  const evaluations = await dependent(
    "evaluations",
    unique(results.map((row) => stringValue(row, "id"))),
  );
  const judgeRuns = await dependent(
    "judge_runs",
    unique(evaluations.map((row) => optionalString(row, "ai_run_id"))),
  );
  const promptVersions = await dependent(
    "prompt_versions",
    unique(judgeRuns.map((row) => optionalString(row, "prompt_version_id"))),
  );
  const judgeRunSources = await dependent(
    "judge_run_sources",
    unique(judgeRuns.map((row) => stringValue(row, "id"))),
  );
  const criterionEvaluations = await dependent(
    "criterion_evaluations",
    unique(evaluations.map((row) => stringValue(row, "id"))),
  );
  const criterionCorrections = await dependent(
    "criterion_corrections",
    unique(selected.map((row) => stringValue(row, "id"))),
  );
  const runs = await dependent(
    "runs",
    unique([
      ...results.map((row) => stringValue(row, "sourcing_run_id")),
      ...samples.map((row) => stringValue(row, "sourcing_run_id")),
    ]),
  );
  const strategyVersions = await dependent(
    "strategy_versions",
    unique([
      ...results.map((row) => stringValue(row, "strategy_version_id")),
      ...runs.map((row) => optionalString(row, "strategy_version_id")),
      ...samples.map((row) => stringValue(row, "strategy_version_id")),
    ]),
  );
  const strategyCriteria = await dependent(
    "strategy_criteria",
    unique(strategyVersions.map((row) => stringValue(row, "id"))),
  );
  const profiles = await dependent(
    "profiles",
    unique([
      ...results.map((row) => stringValue(row, "profile_snapshot_id")),
      ...evaluations.map((row) => stringValue(row, "profile_snapshot_id")),
      ...samples.map((row) => stringValue(row, "profile_snapshot_id")),
    ]),
  );
  const roles = await dependent(
    "roles",
    unique([
      ...selected.map((row) => stringValue(row, "selection_role_id")),
      ...samples.map((row) => stringValue(row, "role_id")),
    ]),
  );
  const companies = await dependent(
    "companies",
    unique(roles.map((row) => stringValue(row, "company_id"))),
  );
  const stateEvents = await dependent("state_events", candidacyIds);
  const feedback =
    candidacyIds.length === 0
      ? Object.freeze([])
      : await rows(client, feedbackSql(classification), [
          unique(
            selected.map((row) => optionalString(row, "feedback_event_id")),
          ),
          candidacyIds,
          asOfText,
        ]);
  const submissions = await dependent("submissions", candidacyIds);
  const submissionIds = unique(
    submissions.map((row) => stringValue(row, "id")),
  );
  const clientDecisions = await dependent("client_decisions", submissionIds);
  const clientDecisionCorrections = await dependent(
    "client_decision_corrections",
    submissionIds,
  );
  const replyLabels =
    candidacyIds.length === 0
      ? Object.freeze([])
      : await rows(client, replyLabelsSql(classification), [
          candidacyIds,
          asOfText,
        ]);
  const replyLabelEvents = await dependent(
    "reply_label_events",
    unique(replyLabels.map((row) => stringValue(row, "message_id"))),
  );
  const roleBrainVersions = await dependent(
    "role_brain_versions",
    unique([
      ...strategyVersions.map((row) =>
        optionalString(row, "role_brain_version_id"),
      ),
      ...runs.map((row) => optionalString(row, "role_brain_version_id")),
      ...feedback.map((row) => optionalString(row, "role_brain_version_id")),
      ...submissions.map((row) => optionalString(row, "role_brain_version_id")),
    ]),
  );
  const companyBrainVersions = await dependent(
    "company_brain_versions",
    unique([
      ...strategyVersions.map((row) =>
        optionalString(row, "company_brain_version_id"),
      ),
      ...runs.map((row) => optionalString(row, "company_brain_version_id")),
    ]),
  );

  return Object.freeze({
    decisions,
    lateDecisionIds: Object.freeze(lateDecisionIds),
    rootIncompleteDecisions: incomplete,
    tables: Object.freeze({
      "app.ai_prompt_versions": promptVersions,
      "app.ai_run_sources": judgeRunSources,
      "app.ai_runs": judgeRuns,
      "app.candidacies": candidacies,
      "app.candidate_evaluations": evaluations,
      "app.candidate_state_events": stateEvents,
      "app.companies": companies,
      "app.company_brain_versions": companyBrainVersions,
      "app.criterion_evaluations": criterionEvaluations,
      "app.criterion_verdict_corrections": criterionCorrections,
      "app.feedback_events": feedback,
      "app.messages+app.replies": replyLabels,
      "app.person_profile_snapshots": profiles,
      "app.reply_label_events": replyLabelEvents,
      "app.role_brain_versions": roleBrainVersions,
      "app.roles": roles,
      "app.sourcing_label_samples": samples,
      "app.sourcing_run_results": results,
      "app.sourcing_runs": runs,
      "app.sourcing_sample_labels": labels,
      "app.strategy_criteria": strategyCriteria,
      "app.strategy_versions": strategyVersions,
      "app.submission_decision_corrections": clientDecisionCorrections,
      "app.submission_decisions": clientDecisions,
      "app.submissions": submissions,
    }),
  });
}

interface LineagePageRow {
  readonly decided_by_as_of: boolean;
  readonly review_action_id: string;
}

/** One page of the lineage door; the door caps a page at 500 rows. */
const lineagePageSize = 500;

export const lineageCompaniesSql = named(
  "lineage_companies",
  "select company.id::text as id from app.companies as company order by company.id",
);

export const lineagePageSql = named(
  "lineage_page",
  `select lineage.review_action_id::text as review_action_id,
  lineage.decided_at <= $3::timestamptz as decided_by_as_of
from private.load_candidate_decision_lineage(
  null::uuid, $1::uuid, null::timestamptz, ${String(lineagePageSize)}, $2::uuid
) as lineage`,
);

/**
 * Every decision the lineage door returns at or before `as_of`, across every
 * Company. The door orders a page by decision time, so paging stops at the
 * first page that reaches past `as_of`.
 */
export async function readLineageDecisionIds(
  client: TrainingDatasetQueryClient,
  asOf: Date,
): Promise<readonly string[]> {
  const companies = await client.query<{ id: string }>(lineageCompaniesSql);
  const ids: string[] = [];
  for (const company of companies.rows) {
    let cursor: string | null = null;
    for (;;) {
      const page: QueryResult<LineagePageRow> =
        await client.query<LineagePageRow>(lineagePageSql, [
          company.id,
          cursor,
          asOf.toISOString(),
        ]);
      let reachedAsOf = false;
      for (const row of page.rows) {
        if (row.decided_by_as_of) ids.push(row.review_action_id);
        else reachedAsOf = true;
      }
      const last = page.rows.at(-1);
      if (
        reachedAsOf ||
        page.rows.length < lineagePageSize ||
        last === undefined
      ) {
        break;
      }
      cursor = last.review_action_id;
    }
  }
  return Object.freeze(ids.sort());
}

export interface TrainingDatasetLineageParity {
  readonly lineageDecisions: number;
  readonly missingFromSelection: number;
  readonly recordedAfterAsOf: number;
  readonly selectedDecisions: number;
  readonly unknownToLineage: number;
}

/**
 * The export's root set and the lineage door must name the same decisions:
 * every door decision at or before `as_of` is either selected or was recorded
 * after `as_of`, and every selected decision is one the door returns.
 */
export function compareSelectionWithLineage(
  selectedIds: readonly string[],
  lateIds: readonly string[],
  lineageIds: readonly string[],
): TrainingDatasetLineageParity {
  const selected = new Set(selectedIds);
  const late = new Set(lateIds);
  const lineage = new Set(lineageIds);
  return Object.freeze({
    lineageDecisions: lineage.size,
    missingFromSelection: [...lineage].filter(
      (id) => !selected.has(id) && !late.has(id),
    ).length,
    recordedAfterAsOf: late.size,
    selectedDecisions: selected.size,
    unknownToLineage: [...selected, ...late].filter((id) => !lineage.has(id))
      .length,
  });
}

export function lineageParityHolds(
  parity: TrainingDatasetLineageParity,
): boolean {
  return parity.missingFromSelection === 0 && parity.unknownToLineage === 0;
}
