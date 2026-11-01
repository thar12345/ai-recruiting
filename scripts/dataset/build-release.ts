import { queryPlanMentionsProtectedAttribute } from "@provena/contracts";
import {
  coarsenInstantToDay,
  coarsenInstantToMonth,
  createTrainingDatasetPseudonymizer,
  filterTrainingDatasetDecisionContext,
  filterTrainingDatasetStructuredFeedback,
  findTrainingDatasetPersonalData,
  generalizeRareTrainingDatasetTitles,
  overlayTrainingDatasetProfile,
  partitionTrainingDatasetEvidence,
  partitionTrainingDatasetStrategyFilters,
  projectTrainingDatasetJudgeOutput,
  pseudonymizeTrainingDatasetEmployerKeys,
  scrubTrainingDatasetFreeText,
  trainingDatasetEntityScopes,
  trainingDatasetScrubTerms,
  trainingDatasetSplitForRole,
  type HmacSha256Hex,
  type TrainingDatasetEntityScope,
  type TrainingDatasetProfile,
  type TrainingDatasetPseudonymizer,
  type TrainingDatasetSplit,
} from "@provena/domain";

import {
  trainingDatasetNeverWrittenColumns,
  type TrainingDatasetClassifiedTable,
  type TrainingDatasetColumnClassification,
} from "./classification.js";
import {
  decideTrainingDatasetConsent,
  trainingDatasetConsentPolicyRule,
  trainingDatasetRowConsented,
  trainingDatasetSampleConsented,
} from "./consent.js";
import type {
  TrainingDatasetSource,
  TrainingDatasetSourceRow,
} from "./selection.js";

/**
 * Turns one snapshot's selected rows into release files (PRO-353 design
 * §8-§11): consent, the projection-version guard, the calibration hold-out,
 * Role-level splits with person-disjoint eval, then a classification-driven
 * writer per table. A writer emits exactly the classified columns of its
 * table that a release may contain, so `read-for-scrub` and `selection-only`
 * columns and every `selection_` helper column never reach a file. Every row
 * then passes the personal-data canary. Nothing here touches the database or
 * the clock, so identical inputs give identical bytes.
 *
 * k-anonymity needs the whole title population, so profiles are held in
 * memory; that is bounded by the number of exported snapshots.
 */

export const trainingDatasetTrainPercent = 80;
export const trainingDatasetTitleK = 5;
export const trainingDatasetSplitsPath = "partitions/splits.jsonl";
export const trainingDatasetAuditPath = "audit/protected_attributes.jsonl";
export const judgeSourceType = "person_profile_snapshot";
/**
 * The judge projection version a release records and the only one it may
 * contain: version 1, the structured profile alone, which the export's profile
 * overlay reproduces. Version 2 added the person's narrative text and their
 * employer's description to the judge's input, neither of which a release
 * carries, so a decision judged under it is not reproducible from the rows and
 * is not exported.
 */
export const trainingDatasetProjectionVersion = 1 as const;

/**
 * The judge projection versions a release may contain. A decision judged under
 * any other version is not exported; the build fails naming how many, unless
 * the operator accepts the loss.
 */
export const trainingDatasetAcceptedProjectionVersions: readonly number[] =
  Object.freeze([trainingDatasetProjectionVersion]);

export type TrainingDatasetRowSplit = TrainingDatasetSplit | "calibration";
type Row = TrainingDatasetSourceRow;
type JsonRecord = Record<string, unknown>;

export interface TrainingDatasetReleaseFile {
  readonly lines: readonly string[];
  readonly path: string;
}

export interface TrainingDatasetReleaseContent {
  readonly files: readonly TrainingDatasetReleaseFile[];
  readonly rowCounts: JsonRecord;
  readonly selection: JsonRecord;
}

export interface TrainingDatasetBuildOptions {
  /** Export without the decisions judged under an unaccepted projection. */
  readonly acceptProjectionMismatch: boolean;
  readonly asOf: Date;
  readonly classification: TrainingDatasetColumnClassification;
  readonly hmac: HmacSha256Hex;
  readonly schemaRevision: string;
}

function fail(): never {
  throw new Error("The training dataset release could not be built.");
}

/** Decisions judged under a projection version outside the allowlist. */
export class TrainingDatasetProjectionMismatch extends Error {
  readonly decisions: number;
  constructor(decisions: number) {
    super("The release holds decisions judged under an unaccepted projection.");
    this.decisions = decisions;
  }
}

function text(row: Row, column: string): string {
  const value = row[column];
  return typeof value === "string" ? value : fail();
}

function optionalText(row: Row, column: string): string | null {
  const value = row[column];
  if (value === null || value === undefined) return null;
  return typeof value === "string" ? value : fail();
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function indexBy(rows: readonly Row[], column = "id"): Map<string, Row> {
  return new Map(rows.map((row) => [text(row, column), row]));
}

function groupBy(rows: readonly Row[], column: string): Map<string, Row[]> {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = optionalText(row, column);
    if (key === null) continue;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return groups;
}

function tableRows(
  source: TrainingDatasetSource,
  name: string,
): readonly Row[] {
  return source.tables[name] ?? fail();
}

function increment(counter: Map<string, number>, key: string, by = 1): void {
  if (by === 0) return;
  counter.set(key, (counter.get(key) ?? 0) + by);
}

function sortedObject(entries: Iterable<[string, unknown]>): JsonRecord {
  return Object.fromEntries(
    [...entries].sort(([left], [right]) => (left < right ? -1 : 1)),
  );
}

/** Every classified pseudonym scope must be one the redaction rules know. */
export function trainingDatasetClassifiedScopes(
  classification: TrainingDatasetColumnClassification,
): readonly string[] {
  return [
    ...new Set(
      classification.tables.flatMap((table) =>
        table.columns.flatMap((column) =>
          column.disposition === "pseudonymize" ? [column.scope] : [],
        ),
      ),
    ),
  ].sort();
}

function requireKnownScopes(
  classification: TrainingDatasetColumnClassification,
): void {
  const known = new Set<string>(trainingDatasetEntityScopes);
  if (
    !trainingDatasetClassifiedScopes(classification).every((scope) =>
      known.has(scope),
    )
  ) {
    fail();
  }
}

/** Splits a role-scoped row inherits: one split, or null when shared. */
function singleSplit(
  splits: Iterable<TrainingDatasetRowSplit>,
): TrainingDatasetRowSplit | null {
  const distinct = new Set(splits);
  return distinct.size === 1 ? ([...distinct][0] ?? null) : null;
}

/**
 * JSON columns written only through their closed projection; writing one as
 * stored is refused, as is any `audit-only` column without its partition.
 */
const projectedColumns: ReadonlySet<string> = new Set([
  "app.ai_runs.output_json",
  "app.feedback_events.structured_feedback_json",
  "app.person_profile_snapshots.profile_json",
  "app.review_actions.decision_context_json",
]);

interface RowContext {
  readonly split: TrainingDatasetRowSplit | null;
  readonly terms: readonly string[];
}

interface Writer {
  readonly audit: JsonRecord[];
  readonly freeTextDropped: Map<string, number>;
  readonly protectedWording: { routed: number };
  readonly pseudonymize: TrainingDatasetPseudonymizer;
}

/** The pseudonym of the row a routed text came from, under its table's id scope. */
function auditRowId(
  writer: Writer,
  table: TrainingDatasetClassifiedTable,
  row: Row,
): string {
  const id = table.columns.find((column) => column.name === "id");
  if (id?.disposition !== "pseudonymize") fail();
  return writer.pseudonymize(
    trainingDatasetEntityScopes.find((scope) => scope === id.scope) ?? fail(),
    text(row, "id"),
  );
}

/**
 * The classified value of one column, or `undefined` when the column is
 * never written. `special` handles the JSON and free-text columns whose
 * projection depends on the row.
 */
function classifiedValue(
  writer: Writer,
  table: TrainingDatasetClassifiedTable,
  column: TrainingDatasetClassifiedTable["columns"][number],
  row: Row,
  context: RowContext,
): unknown {
  const value = row[column.name];
  switch (column.disposition) {
    case "read-for-scrub":
    case "selection-only":
      return undefined;
    case "pseudonymize":
      if (value === null || value === undefined) return null;
      return writer.pseudonymize(
        trainingDatasetEntityScopes.find((scope) => scope === column.scope) ??
          fail(),
        typeof value === "string" ? value : fail(),
      );
    case "coarsen":
      if (value === null || value === undefined) return null;
      if (!(value instanceof Date) && typeof value !== "string") fail();
      return column.precision === "day"
        ? coarsenInstantToDay(value)
        : coarsenInstantToMonth(value);
    case "gate": {
      if (value === null || value === undefined) return null;
      const raw = typeof value === "string" ? value : fail();
      // Every free-text column obeys the audit rule for protected wording
      // (owner decision D4): a Member's reason, a judge's explanation or a
      // note that asks for an age or a gender is kept out of the features, and
      // over-flagging costs the model only that one text.
      if (mentionsProtectedAttribute(raw)) {
        writer.protectedWording.routed += 1;
        writer.audit.push({
          kind: "protected_wording",
          row_id: auditRowId(writer, table, row),
          source: `${table.name}.${column.name}`,
          split: context.split,
          text: scrubTrainingDatasetFreeText(raw, context.terms).value,
        });
        return null;
      }
      const scrubbed = scrubTrainingDatasetFreeText(raw, context.terms);
      if (scrubbed.reason !== null) {
        increment(writer.freeTextDropped, `${table.name}.${column.name}`);
      }
      return scrubbed.value;
    }
    case "include":
      if (projectedColumns.has(`${table.name}.${column.name}`)) fail();
      return value instanceof Date ? value.toISOString() : (value ?? null);
    case "audit-only":
      return fail();
  }
}

/**
 * The written row for `table`: its classified columns in classification
 * order, with `overrides` replacing the JSON columns a table-specific rule
 * projects, then the row's split.
 */
function writeRow(
  writer: Writer,
  table: TrainingDatasetClassifiedTable,
  row: Row,
  context: RowContext,
  overrides: JsonRecord = {},
): JsonRecord {
  const written: JsonRecord = {};
  for (const column of table.columns) {
    if (column.name in overrides) {
      written[column.name] = overrides[column.name];
      continue;
    }
    const value = classifiedValue(writer, table, column, row, context);
    if (value !== undefined) written[column.name] = value;
  }
  return written;
}

function withSplit(
  row: JsonRecord,
  split: TrainingDatasetRowSplit | null,
): JsonRecord {
  return { ...row, split };
}

/** Requirement rules a Member wrote about employers, at any group depth. */
function scrubEmployerRuleValues(
  rule: unknown,
  terms: readonly string[],
  onDropped: () => void,
): unknown {
  if (!isRecord(rule)) return rule;
  if (rule.kind === "group" && Array.isArray(rule.rules)) {
    return {
      ...rule,
      rules: rule.rules.map((child) =>
        scrubEmployerRuleValues(child, terms, onDropped),
      ),
    };
  }
  if (rule.kind !== "employer" || !Array.isArray(rule.values)) return rule;
  return {
    ...rule,
    values: rule.values.map((value) => {
      if (typeof value !== "string") return value;
      const scrubbed = scrubTrainingDatasetFreeText(value, terms);
      if (scrubbed.reason !== null) onDropped();
      return scrubbed.value;
    }),
  };
}

/**
 * Employer names stay in criteria (legal decision Q3) except the client
 * Company's own name and domain, which never leave (Q5).
 */
function scrubClientEmployers(
  features: unknown,
  terms: readonly string[],
  onDropped: () => void,
): unknown {
  if (!isRecord(features) || !Array.isArray(features.requirements)) {
    return features;
  }
  return {
    ...features,
    requirements: features.requirements.map((requirement) =>
      isRecord(requirement)
        ? {
            ...requirement,
            rule: scrubEmployerRuleValues(requirement.rule, terms, onDropped),
          }
        : requirement,
    ),
  };
}

/** The same matcher that refuses a query plan asking for an age or a gender. */
function mentionsProtectedAttribute(value: string): boolean {
  return queryPlanMentionsProtectedAttribute({ variants: [{ query: value }] });
}

interface QuarantinedWording {
  readonly source: string;
  readonly text: string;
}

/**
 * Free text that asks for an age or a gender belongs in the audit partition
 * only (owner decision D4), wherever the Member or the agent wrote it. The
 * strategy filters' label, judgement, ranking, definition and note texts are
 * moved when they hit the matcher, and every note when `routeAllNotes` (the
 * version holds a protected requirement, and an assumption or an answer is
 * where its wording would be restated). Returns the features without them.
 */
function quarantineProtectedWording(
  features: unknown,
  routeAllNotes: boolean,
): { features: unknown; quarantined: QuarantinedWording[] } {
  const quarantined: QuarantinedWording[] = [];
  const route = (value: unknown, source: string, force: boolean): unknown => {
    if (typeof value !== "string") return value;
    if (!force && !mentionsProtectedAttribute(value)) return value;
    quarantined.push({ source, text: value });
    return null;
  };
  const routeRule = (rule: unknown, source: string): unknown => {
    if (!isRecord(rule)) return rule;
    if (rule.kind === "group" && Array.isArray(rule.rules)) {
      return {
        ...rule,
        rules: rule.rules.map((child, index) =>
          routeRule(child, `${source}.rules.${String(index)}`),
        ),
      };
    }
    return rule.kind === "judgement"
      ? { ...rule, text: route(rule.text, `${source}.text`, false) }
      : rule;
  };
  const eachRecord = (
    value: unknown,
    source: string,
    transform: (entry: JsonRecord, entrySource: string) => JsonRecord,
  ): unknown =>
    Array.isArray(value)
      ? value.map((entry, index) =>
          isRecord(entry)
            ? transform(entry, `${source}.${String(index)}`)
            : entry,
        )
      : value;
  if (!isRecord(features)) return { features, quarantined };
  const routed: JsonRecord = { ...features };
  if ("requirements" in routed) {
    routed.requirements = eachRecord(
      routed.requirements,
      "requirements",
      (entry, source) => ({
        ...entry,
        label: route(entry.label, `${source}.label`, false),
        rule: routeRule(entry.rule, `${source}.rule`),
      }),
    );
  }
  if ("ranking" in routed) {
    routed.ranking = eachRecord(routed.ranking, "ranking", (entry, source) => ({
      ...entry,
      text: route(entry.text, `${source}.text`, false),
    }));
  }
  if ("definitions" in routed) {
    routed.definitions = eachRecord(
      routed.definitions,
      "definitions",
      (entry, source) => ({
        ...entry,
        name: route(entry.name, `${source}.name`, false),
      }),
    );
  }
  if (isRecord(routed.notes)) {
    routed.notes = Object.fromEntries(
      Object.entries(routed.notes).map(([key, value]) => [
        key,
        Array.isArray(value)
          ? value.map((note, index) =>
              route(note, `notes.${key}.${String(index)}`, routeAllNotes),
            )
          : route(value, `notes.${key}`, routeAllNotes),
      ]),
    );
  }
  return { features: routed, quarantined };
}

function profileTermsByPerson(profiles: readonly Row[]): Map<string, string[]> {
  const terms = new Map<string, Set<string>>();
  for (const profile of profiles) {
    const person = text(profile, "person_id");
    const set = terms.get(person) ?? new Set<string>();
    for (const term of trainingDatasetScrubTerms({
      firstName: optionalText(profile, "first_name"),
      fullName: optionalText(profile, "full_name"),
      lastName: optionalText(profile, "last_name"),
    })) {
      set.add(term);
    }
    terms.set(person, set);
  }
  return new Map([...terms].map(([person, set]) => [person, [...set].sort()]));
}

function companyTermsById(companies: readonly Row[]): Map<string, string[]> {
  return new Map(
    companies.map((company) => [
      text(company, "id"),
      [
        ...trainingDatasetScrubTerms({
          companyDomain: optionalText(company, "primary_domain"),
          companyName: optionalText(company, "name"),
        }),
      ],
    ]),
  );
}

function combinedTerms(...lists: (readonly string[] | undefined)[]): string[] {
  return [...new Set(lists.flatMap((list) => list ?? []))].sort();
}

/**
 * A written row may carry no column the classification keeps out of every
 * release, under any table of its file.
 */
export function assertNoNeverWrittenColumns(
  classification: TrainingDatasetColumnClassification,
  files: readonly TrainingDatasetReleaseFile[],
): number {
  const neverWritten = new Map<string, Set<string>>();
  for (const qualified of trainingDatasetNeverWrittenColumns(classification)) {
    const column = qualified.slice(qualified.lastIndexOf(".") + 1);
    const tableName = qualified.slice(0, qualified.lastIndexOf("."));
    const output = classification.tables.find(
      ({ name }) => name === tableName,
    )?.output;
    if (output === null || output === undefined) continue;
    const set = neverWritten.get(output) ?? new Set<string>();
    set.add(column);
    neverWritten.set(output, set);
  }
  let checked = 0;
  for (const file of files) {
    const forbidden = neverWritten.get(file.path);
    for (const line of file.lines) {
      const row: unknown = JSON.parse(line);
      if (!isRecord(row)) fail();
      for (const key of Object.keys(row)) {
        if (key.startsWith("selection_") || forbidden?.has(key) === true) {
          throw new Error(
            "The training dataset release contains a never-written column.",
          );
        }
      }
      checked += 1;
    }
  }
  return checked;
}

/** The output canary: no personal-data shape in any key or string leaf. */
export function assertNoTrainingDatasetPersonalData(
  files: readonly TrainingDatasetReleaseFile[],
): void {
  for (const file of files) {
    for (const line of file.lines) {
      if (
        findTrainingDatasetPersonalData(JSON.parse(line) as unknown).length > 0
      ) {
        throw new Error("The training dataset release failed its canary.");
      }
    }
  }
}

export function buildTrainingDatasetRelease(
  source: TrainingDatasetSource,
  options: TrainingDatasetBuildOptions,
): TrainingDatasetReleaseContent {
  const { classification, hmac } = options;
  requireKnownScopes(classification);
  const table = (name: string) =>
    classification.tables.find((entry) => entry.name === name) ?? fail();
  const writer: Writer = {
    audit: [],
    freeTextDropped: new Map(),
    protectedWording: { routed: 0 },
    pseudonymize: createTrainingDatasetPseudonymizer(hmac),
  };
  const pseudonymize = writer.pseudonymize;

  // Consent (§7, Q1).
  const consent = decideTrainingDatasetConsent(source.decisions);
  const admitted = new Set(consent.admittedDecisionIds);
  const decisions = source.decisions.filter((row) =>
    admitted.has(text(row, "id")),
  );

  const results = indexBy(tableRows(source, "app.sourcing_run_results"));
  const evaluationsByResult = groupBy(
    tableRows(source, "app.candidate_evaluations"),
    "sourcing_run_result_id",
  );
  const judgeRuns = indexBy(tableRows(source, "app.ai_runs"));
  const resultOf = (decision: Row) =>
    results.get(text(decision, "sourcing_run_result_id")) ?? fail();
  const evaluationsOf = (result: Row) =>
    (evaluationsByResult.get(text(result, "id")) ?? []).filter(
      (evaluation) =>
        text(evaluation, "strategy_version_id") ===
        text(result, "strategy_version_id"),
    );
  const judgeRunsOf = (result: Row) =>
    evaluationsOf(result).flatMap((evaluation) => {
      const id = optionalText(evaluation, "ai_run_id");
      const run = id === null ? undefined : judgeRuns.get(id);
      return run === undefined ? [] : [run];
    });

  // A release never mixes judge projections (§8.2).
  let projectionVersionMismatch = 0;
  const projected = decisions.filter((decision) => {
    const mismatch = judgeRunsOf(resultOf(decision)).some(
      (run) =>
        !trainingDatasetAcceptedProjectionVersions.includes(
          projectTrainingDatasetJudgeOutput(run.output_json)
            .projectionVersion ?? Number.NaN,
        ),
    );
    if (mismatch) projectionVersionMismatch += 1;
    return !mismatch;
  });
  if (projectionVersionMismatch > 0 && !options.acceptProjectionMismatch) {
    throw new TrainingDatasetProjectionMismatch(projectionVersionMismatch);
  }

  // Calibration hold-out (§11): sampled (Role, person) pairs leave every split.
  const allSamples = tableRows(source, "app.sourcing_label_samples");
  const samples = allSamples.filter(trainingDatasetSampleConsented);
  const heldOut = new Set(
    samples.map(
      (sample) => `${text(sample, "role_id")}|${text(sample, "person_id")}`,
    ),
  );
  const pairOf = (decision: Row) =>
    `${text(decision, "selection_role_id")}|${text(decision, "selection_person_id")}`;
  const withoutCalibration = projected.filter(
    (decision) => !heldOut.has(pairOf(decision)),
  );
  const calibrationHoldOutDecisions =
    projected.length - withoutCalibration.length;

  // Role-level splits, then person-disjoint eval (§11).
  const roleSplits = new Map<string, TrainingDatasetSplit>();
  const splitOfRole = (roleId: string): TrainingDatasetSplit => {
    const known = roleSplits.get(roleId);
    if (known !== undefined) return known;
    const split = trainingDatasetSplitForRole(
      hmac,
      roleId,
      trainingDatasetTrainPercent,
    );
    roleSplits.set(roleId, split);
    return split;
  };
  const decisionSplit = (decision: Row) =>
    splitOfRole(text(decision, "selection_role_id"));
  const trainPeople = new Set(
    withoutCalibration
      .filter((decision) => decisionSplit(decision) === "train")
      .map((decision) => text(decision, "selection_person_id")),
  );
  const evalPeople = new Set(
    withoutCalibration
      .filter((decision) => decisionSplit(decision) === "eval")
      .map((decision) => text(decision, "selection_person_id")),
  );
  const personCrossSplitOverlap = [...evalPeople].filter((person) =>
    trainPeople.has(person),
  ).length;
  const finalDecisions = withoutCalibration.filter(
    (decision) =>
      decisionSplit(decision) === "train" ||
      !trainPeople.has(text(decision, "selection_person_id")),
  );
  const evalDroppedForPersonOverlap =
    withoutCalibration.length - finalDecisions.length;

  // Rows reachable from the final decisions and the admitted samples.
  const decisionIds = new Set(finalDecisions.map((row) => text(row, "id")));
  const finalResults = finalDecisions.map(resultOf);
  const candidacySplit = new Map(
    finalDecisions.map((decision) => [
      text(decision, "candidacy_id"),
      decisionSplit(decision),
    ]),
  );
  const finalEvaluations = finalResults.flatMap(evaluationsOf);
  const evaluationIds = new Set(finalEvaluations.map((row) => text(row, "id")));
  const finalJudgeRuns = [
    ...new Map(
      finalResults.flatMap(judgeRunsOf).map((run) => [text(run, "id"), run]),
    ).values(),
  ];
  const judgeRunIds = new Set(finalJudgeRuns.map((row) => text(row, "id")));
  const judgeRunRoles = new Map<string, TrainingDatasetRowSplit[]>();
  for (const evaluation of finalEvaluations) {
    const runId = optionalText(evaluation, "ai_run_id");
    if (runId === null || !judgeRunIds.has(runId)) continue;
    const splits = judgeRunRoles.get(runId) ?? [];
    splits.push(splitOfRole(text(evaluation, "role_id")));
    judgeRunRoles.set(runId, splits);
  }
  const judgeRunSplit = new Map<string, TrainingDatasetRowSplit | null>(
    [...judgeRunRoles].map(([runId, splits]) => [runId, singleSplit(splits)]),
  );
  const judgeSources = tableRows(source, "app.ai_run_sources").filter((row) =>
    judgeRunIds.has(text(row, "ai_run_id")),
  );
  if (judgeSources.some((row) => row.source_type !== judgeSourceType)) {
    throw new Error(
      "A judge run cites a source that is not a profile snapshot.",
    );
  }
  const promptVersionIds = new Set(
    finalJudgeRuns.flatMap((run) => {
      const id = optionalText(run, "prompt_version_id");
      return id === null ? [] : [id];
    }),
  );

  const stateEvents = tableRows(source, "app.candidate_state_events").filter(
    (row) => candidacySplit.has(text(row, "candidacy_id")),
  );
  const decisionFeedbackIds = new Set(
    finalDecisions.flatMap((decision) => {
      const id = optionalText(decision, "feedback_event_id");
      return id === null ? [] : [id];
    }),
  );
  const feedback = tableRows(source, "app.feedback_events").filter(
    (row) =>
      decisionFeedbackIds.has(text(row, "id")) ||
      candidacySplit.has(optionalText(row, "candidacy_id") ?? ""),
  );
  const submissions = tableRows(source, "app.submissions").filter((row) =>
    candidacySplit.has(text(row, "candidacy_id")),
  );
  const replyLabels = tableRows(source, "app.messages+app.replies").filter(
    (row) => candidacySplit.has(text(row, "candidacy_id")),
  );
  let outcomeRowsExcludedByConsent = 0;
  const consented = (rows: readonly Row[]) => {
    const kept = rows.filter(trainingDatasetRowConsented);
    outcomeRowsExcludedByConsent += rows.length - kept.length;
    return kept;
  };
  const keptStateEvents = consented(stateEvents);
  const keptFeedback = consented(feedback);
  const keptSubmissions = consented(submissions);
  const submissionSplit = new Map(
    keptSubmissions.map((row) => [
      text(row, "id"),
      candidacySplit.get(text(row, "candidacy_id")) ?? fail(),
    ]),
  );
  const keptClientDecisions = consented(
    tableRows(source, "app.submission_decisions").filter((row) =>
      submissionSplit.has(text(row, "submission_id")),
    ),
  );
  const keptClientDecisionCorrections = consented(
    tableRows(source, "app.submission_decision_corrections").filter((row) =>
      submissionSplit.has(text(row, "submission_id")),
    ),
  );
  const keptReplyLabels = consented(replyLabels);
  const messageSplit = new Map(
    keptReplyLabels.map((row) => [
      text(row, "message_id"),
      candidacySplit.get(text(row, "candidacy_id")) ?? fail(),
    ]),
  );
  const keptReplyLabelEvents = consented(
    tableRows(source, "app.reply_label_events").filter((row) =>
      messageSplit.has(text(row, "reply_message_id")),
    ),
  );

  const sampleIds = new Set(samples.map((row) => text(row, "id")));
  const allLabels = tableRows(source, "app.sourcing_sample_labels");
  const labels = allLabels.filter(
    (row) =>
      sampleIds.has(text(row, "sample_id")) && trainingDatasetRowConsented(row),
  );

  const runs = indexBy(tableRows(source, "app.sourcing_runs"));
  const runIds = new Set([
    ...finalResults.map((row) => text(row, "sourcing_run_id")),
    ...samples.map((row) => text(row, "sourcing_run_id")),
  ]);
  const finalRuns = [...runIds].map((id) => runs.get(id) ?? fail());
  const strategyVersionRoles = new Map<string, Set<string>>();
  const noteStrategyRole = (versionId: string | null, roleId: string) => {
    if (versionId === null) return;
    const set = strategyVersionRoles.get(versionId) ?? new Set<string>();
    set.add(roleId);
    strategyVersionRoles.set(versionId, set);
  };
  for (const row of [...finalResults, ...samples]) {
    noteStrategyRole(text(row, "strategy_version_id"), text(row, "role_id"));
  }
  for (const run of finalRuns) {
    noteStrategyRole(
      optionalText(run, "strategy_version_id"),
      text(run, "role_id"),
    );
  }
  const strategyVersions = tableRows(source, "app.strategy_versions").filter(
    (row) => strategyVersionRoles.has(text(row, "id")),
  );
  if (strategyVersions.length !== strategyVersionRoles.size) fail();
  const strategyCriteria = tableRows(source, "app.strategy_criteria").filter(
    (row) => strategyVersionRoles.has(text(row, "strategy_version_id")),
  );

  const roleIds = new Set([
    ...finalDecisions.map((row) => text(row, "selection_role_id")),
    ...samples.map((row) => text(row, "role_id")),
    ...finalRuns.map((row) => text(row, "role_id")),
  ]);
  const roles = tableRows(source, "app.roles").filter((row) =>
    roleIds.has(text(row, "id")),
  );
  const roleCompany = new Map(
    roles.map((row) => [text(row, "id"), text(row, "company_id")]),
  );
  const companyIds = new Set(roleCompany.values());
  const companies = tableRows(source, "app.companies").filter((row) =>
    companyIds.has(text(row, "id")),
  );

  const snapshotUses = new Map<string, TrainingDatasetRowSplit[]>();
  const noteSnapshot = (id: string, split: TrainingDatasetRowSplit) => {
    const uses = snapshotUses.get(id) ?? [];
    uses.push(split);
    snapshotUses.set(id, uses);
  };
  for (const row of [...finalResults, ...finalEvaluations]) {
    noteSnapshot(
      text(row, "profile_snapshot_id"),
      splitOfRole(text(row, "role_id")),
    );
  }
  for (const sample of samples) {
    noteSnapshot(text(sample, "profile_snapshot_id"), "calibration");
  }
  const profiles = tableRows(source, "app.person_profile_snapshots").filter(
    (row) => snapshotUses.has(text(row, "id")),
  );

  const brainIds = (column: string, rows: readonly Row[]) =>
    rows.flatMap((row) => {
      const id = optionalText(row, column);
      return id === null ? [] : [id];
    });
  const roleBrainVersionIds = new Set(
    brainIds("role_brain_version_id", [
      ...strategyVersions,
      ...finalRuns,
      ...keptFeedback,
      ...keptSubmissions,
    ]),
  );
  const companyBrainVersionIds = new Set(
    brainIds("company_brain_version_id", [...strategyVersions, ...finalRuns]),
  );

  // Scrub terms: the data subject's names and the client Company's.
  const personTerms = profileTermsByPerson(
    tableRows(source, "app.person_profile_snapshots"),
  );
  const companyTerms = companyTermsById(companies);
  const clientTermsOfRole = (roleId: string | null) =>
    roleId === null
      ? []
      : (companyTerms.get(roleCompany.get(roleId) ?? "") ?? []);
  const subjectTerms = (personId: string | null, roleId: string | null) =>
    combinedTerms(
      personId === null ? [] : personTerms.get(personId),
      clientTermsOfRole(roleId),
    );
  const strategyRole = (versionId: string) =>
    [...(strategyVersionRoles.get(versionId) ?? [])].sort()[0] ?? null;
  const strategySplit = (versionId: string) =>
    singleSplit(
      [...(strategyVersionRoles.get(versionId) ?? [])].map(splitOfRole),
    );

  const files = new Map<string, JsonRecord[]>();
  for (const entry of classification.tables) {
    if (entry.output !== null) files.set(entry.output, []);
  }
  const emit = (path: string, row: JsonRecord) => {
    (files.get(path) ?? fail()).push(row);
  };
  const audit = writer.audit;

  // Strategy versions first: their protected requirement ids drive evidence.
  const protectedRequirements = new Map<string, readonly string[]>();
  const strategyTable = table("app.strategy_versions");
  for (const version of strategyVersions) {
    const versionId = text(version, "id");
    const role = strategyRole(versionId);
    const clientTerms = clientTermsOfRole(role);
    const partition = partitionTrainingDatasetStrategyFilters(
      version.filters_json ?? null,
      clientTerms,
    );
    let dropped = partition.freeTextDropped;
    const features = scrubClientEmployers(
      partition.features,
      clientTerms,
      () => {
        dropped += 1;
      },
    );
    const protectedVersion = partition.audit.rules.length > 0;
    const wording = quarantineProtectedWording(features, protectedVersion);
    const promptText = optionalText(version, "prompt_text");
    const promptRouted =
      promptText !== null &&
      (protectedVersion || mentionsProtectedAttribute(promptText));
    if (promptRouted) {
      wording.quarantined.push({
        source: "prompt_text",
        text: promptText,
      });
    }
    increment(
      writer.freeTextDropped,
      "app.strategy_versions.filters_json",
      dropped,
    );
    protectedRequirements.set(versionId, partition.audit.requirementIds);
    const split = strategySplit(versionId);
    emit(
      strategyTable.output ?? fail(),
      withSplit(
        writeRow(
          writer,
          strategyTable,
          version,
          { split, terms: clientTerms },
          {
            filters_json: wording.features,
            ...(promptRouted ? { prompt_text: null } : {}),
          },
        ),
        split,
      ),
    );
    for (const entry of wording.quarantined) {
      // Scrubbed like the feature text it replaces: the audit partition may
      // hold a protected value, never a name or a contact.
      const scrubbed = scrubTrainingDatasetFreeText(entry.text, clientTerms);
      writer.protectedWording.routed += 1;
      audit.push({
        kind: "protected_wording",
        source: entry.source,
        split,
        strategy_version_id: pseudonymize("strategy_version", versionId),
        text: scrubbed.value,
      });
    }
    for (const rule of partition.audit.rules) {
      audit.push({
        kind: "rule",
        rule: {
          alias: rule.alias,
          allowance: rule.allowance,
          label: rule.label,
          requirementId: rule.requirementId,
          rule: rule.rule,
          ruleKinds: rule.ruleKinds,
        },
        split,
        strategy_version_id: pseudonymize("strategy_version", versionId),
      });
    }
    if (partition.audit.queryPlan !== null) {
      audit.push({
        kind: "query_plan",
        query_plan: partition.audit.queryPlan,
        split,
        strategy_version_id: pseudonymize("strategy_version", versionId),
      });
    }
    for (const filter of partition.audit.derivedFilters) {
      audit.push({
        filter,
        kind: "derived_filter",
        split,
        strategy_version_id: pseudonymize("strategy_version", versionId),
      });
    }
  }

  const evidenceRow = (
    tableName: string,
    column: string,
    row: Row,
    terms: readonly string[],
    split: TrainingDatasetRowSplit | null,
    rowScope: TrainingDatasetEntityScope,
  ): unknown => {
    const versionId = text(row, "strategy_version_id");
    const partition = partitionTrainingDatasetEvidence(
      row[column] ?? null,
      protectedRequirements.get(versionId) ?? [],
      terms,
    );
    increment(
      writer.freeTextDropped,
      `${tableName}.${column}`,
      partition.freeTextDropped,
    );
    for (const entry of partition.audit) {
      audit.push({
        evidence: { ...entry },
        kind: "evidence",
        row_id: pseudonymize(rowScope, text(row, "id")),
        source: tableName,
        split,
        strategy_version_id: pseudonymize("strategy_version", versionId),
      });
    }
    return partition.features;
  };

  const write = (
    tableName: string,
    rows: readonly Row[],
    contextOf: (row: Row) => RowContext,
    overridesOf: (row: Row, context: RowContext) => JsonRecord = () => ({}),
  ) => {
    const entry = table(tableName);
    for (const row of rows) {
      const context = contextOf(row);
      emit(
        entry.output ?? fail(),
        withSplit(
          writeRow(writer, entry, row, context, overridesOf(row, context)),
          context.split,
        ),
      );
    }
  };

  write(
    "app.review_actions",
    finalDecisions,
    (row) => ({ split: decisionSplit(row), terms: [] }),
    (row) => ({
      decision_context_json: filterTrainingDatasetDecisionContext(
        row.decision_context_json,
        pseudonymize,
      ),
    }),
  );
  write(
    "app.sourcing_run_results",
    finalResults,
    (row) => ({
      split: splitOfRole(text(row, "role_id")),
      terms: subjectTerms(text(row, "person_id"), text(row, "role_id")),
    }),
    (row, context) => ({
      code_checklist_evidence_json: evidenceRow(
        "app.sourcing_run_results",
        "code_checklist_evidence_json",
        row,
        context.terms,
        context.split,
        "result",
      ),
    }),
  );
  const evaluationContext = new Map<string, RowContext>(
    finalEvaluations.map((row) => [
      text(row, "id"),
      {
        split: splitOfRole(text(row, "role_id")),
        terms: subjectTerms(text(row, "person_id"), text(row, "role_id")),
      },
    ]),
  );
  write(
    "app.candidate_evaluations",
    finalEvaluations,
    (row) => evaluationContext.get(text(row, "id")) ?? fail(),
    (row, context) => ({
      checklist_evidence_json: evidenceRow(
        "app.candidate_evaluations",
        "checklist_evidence_json",
        row,
        context.terms,
        context.split,
        "evaluation",
      ),
    }),
  );
  write(
    "app.criterion_evaluations",
    tableRows(source, "app.criterion_evaluations").filter((row) =>
      evaluationIds.has(text(row, "candidate_evaluation_id")),
    ),
    (row) =>
      evaluationContext.get(text(row, "candidate_evaluation_id")) ?? fail(),
  );
  write(
    "app.criterion_verdict_corrections",
    tableRows(source, "app.criterion_verdict_corrections").filter(
      (row) =>
        decisionIds.has(text(row, "review_action_id")) &&
        evaluationIds.has(text(row, "candidate_evaluation_id")),
    ),
    (row) =>
      evaluationContext.get(text(row, "candidate_evaluation_id")) ?? fail(),
  );
  write(
    "app.ai_runs",
    finalJudgeRuns,
    (row) => ({ split: judgeRunSplit.get(text(row, "id")) ?? null, terms: [] }),
    (row) => ({
      output_json: projectTrainingDatasetJudgeOutput(row.output_json),
    }),
  );
  write("app.ai_run_sources", judgeSources, (row) => ({
    split: judgeRunSplit.get(text(row, "ai_run_id")) ?? null,
    terms: [],
  }));
  write(
    "app.ai_prompt_versions",
    tableRows(source, "app.ai_prompt_versions").filter((row) =>
      promptVersionIds.has(text(row, "id")),
    ),
    () => ({ split: null, terms: [] }),
  );
  write("app.sourcing_runs", finalRuns, (row) => ({
    split: splitOfRole(text(row, "role_id")),
    terms: [],
  }));
  write("app.strategy_criteria", strategyCriteria, (row) => {
    const versionId = text(row, "strategy_version_id");
    return {
      split: strategySplit(versionId),
      terms: clientTermsOfRole(strategyRole(versionId)),
    };
  });
  write(
    "app.candidacies",
    tableRows(source, "app.candidacies").filter((row) =>
      candidacySplit.has(text(row, "id")),
    ),
    (row) => ({
      split: candidacySplit.get(text(row, "id")) ?? fail(),
      terms: [],
    }),
  );
  write("app.candidate_state_events", keptStateEvents, (row) => ({
    split: candidacySplit.get(text(row, "candidacy_id")) ?? fail(),
    terms: [],
  }));
  const candidacyPerson = new Map(
    finalDecisions.map((row) => [
      text(row, "candidacy_id"),
      text(row, "selection_person_id"),
    ]),
  );
  const decisionCandidacyByFeedback = new Map(
    finalDecisions.flatMap((decision) => {
      const id = optionalText(decision, "feedback_event_id");
      return id === null ? [] : [[id, text(decision, "candidacy_id")] as const];
    }),
  );
  write(
    "app.feedback_events",
    keptFeedback,
    (row) => {
      const key =
        optionalText(row, "candidacy_id") ??
        decisionCandidacyByFeedback.get(text(row, "id")) ??
        null;
      return {
        split: key === null ? null : (candidacySplit.get(key) ?? null),
        terms: subjectTerms(
          key === null ? null : (candidacyPerson.get(key) ?? null),
          optionalText(row, "role_id"),
        ),
      };
    },
    (row) => ({
      structured_feedback_json: filterTrainingDatasetStructuredFeedback(
        row.structured_feedback_json,
        pseudonymize,
      ),
    }),
  );
  write("app.submissions", keptSubmissions, (row) => ({
    split: submissionSplit.get(text(row, "id")) ?? fail(),
    terms: [],
  }));
  write("app.submission_decisions", keptClientDecisions, (row) => ({
    split: submissionSplit.get(text(row, "submission_id")) ?? fail(),
    terms: [],
  }));
  write(
    "app.submission_decision_corrections",
    keptClientDecisionCorrections,
    (row) => ({
      split: submissionSplit.get(text(row, "submission_id")) ?? fail(),
      terms: [],
    }),
  );
  const messagesTable = table("app.messages");
  const repliesTable = table("app.replies");
  if (messagesTable.output !== repliesTable.output) fail();
  for (const row of keptReplyLabels) {
    const context = {
      split: messageSplit.get(text(row, "message_id")) ?? fail(),
      terms: [],
    };
    emit(
      messagesTable.output ?? fail(),
      withSplit(
        {
          ...writeRow(writer, messagesTable, row, context),
          ...writeRow(writer, repliesTable, row, context),
        },
        context.split,
      ),
    );
  }
  write("app.reply_label_events", keptReplyLabelEvents, (row) => ({
    split: messageSplit.get(text(row, "reply_message_id")) ?? fail(),
    terms: [],
  }));
  write("app.roles", roles, (row) => ({
    split: splitOfRole(text(row, "id")),
    terms: [],
  }));
  write("app.companies", companies, () => ({ split: null, terms: [] }));
  write(
    "app.role_brain_versions",
    tableRows(source, "app.role_brain_versions").filter((row) =>
      roleBrainVersionIds.has(text(row, "id")),
    ),
    () => ({ split: null, terms: [] }),
  );
  write(
    "app.company_brain_versions",
    tableRows(source, "app.company_brain_versions").filter((row) =>
      companyBrainVersionIds.has(text(row, "id")),
    ),
    () => ({ split: null, terms: [] }),
  );
  write("app.sourcing_label_samples", samples, () => ({
    split: "calibration",
    terms: [],
  }));
  const sampleSubject = new Map(
    samples.map((row) => [
      text(row, "id"),
      subjectTerms(text(row, "person_id"), text(row, "role_id")),
    ]),
  );
  write("app.sourcing_sample_labels", labels, (row) => ({
    split: "calibration",
    terms: sampleSubject.get(text(row, "sample_id")) ?? fail(),
  }));

  // Profiles: the judge's projection, the export overlay, then k-anonymity.
  const profileTable = table("app.person_profile_snapshots");
  let profilesRedacted = 0;
  const overlays: { profile: TrainingDatasetProfile; subject: string }[] = [];
  const profileRows: { row: Row; overlayIndex: number | null }[] = [];
  for (const row of profiles) {
    const stored = row.profile_json;
    const redacted =
      row.profile_redacted_at !== null ||
      !isRecord(stored) ||
      stored.redacted === true;
    if (redacted) {
      profilesRedacted += 1;
      profileRows.push({ overlayIndex: null, row });
      continue;
    }
    const overlay = overlayTrainingDatasetProfile(
      stored,
      optionalText(row, "country_code"),
      personTerms.get(text(row, "person_id")) ?? [],
    );
    increment(
      writer.freeTextDropped,
      "app.person_profile_snapshots.profile_json",
      overlay.scrubbedFieldCount,
    );
    profileRows.push({ overlayIndex: overlays.length, row });
    overlays.push({
      profile: overlay.profile,
      subject: pseudonymize("person", text(row, "person_id")),
    });
  }
  const generalized = generalizeRareTrainingDatasetTitles(
    overlays,
    trainingDatasetTitleK,
  );
  for (const { overlayIndex, row } of profileRows) {
    const uses = snapshotUses.get(text(row, "id")) ?? [];
    const split = uses.every((use) => use === "calibration")
      ? "calibration"
      : singleSplit(uses.filter((use) => use !== "calibration"));
    const profile =
      overlayIndex === null
        ? null
        : pseudonymizeTrainingDatasetEmployerKeys(
            generalized.profiles[overlayIndex] ?? fail(),
            hmac,
          );
    emit(profileTable.output ?? fail(), {
      ...withSplit(
        writeRow(
          writer,
          profileTable,
          row,
          { split, terms: [] },
          {
            profile_json: profile,
          },
        ),
        split,
      ),
      profile_available: profile !== null,
    });
  }

  emitSplits(files, roles, pseudonymize, splitOfRole);

  const releaseFiles: TrainingDatasetReleaseFile[] = [
    ...[...files].map(([path, rows]) => ({
      lines: rows.map((row) => JSON.stringify(row)).sort(),
      path,
    })),
    {
      lines: audit.map((row) => JSON.stringify(row)).sort(),
      path: trainingDatasetAuditPath,
    },
  ].sort((left, right) => (left.path < right.path ? -1 : 1));
  assertNoNeverWrittenColumns(classification, releaseFiles);
  assertNoTrainingDatasetPersonalData(releaseFiles);

  const includedCompanyPseudonyms = [
    ...new Set(
      finalDecisions.map((row) =>
        pseudonymize("company", text(row, "selection_company_id")),
      ),
    ),
  ].sort();

  const rowCounts = sortedObject([
    ["calibrationHoldOutDecisions", calibrationHoldOutDecisions],
    ["companiesDeniedAtSnapshot", consent.companiesDeniedAtSnapshot],
    ["decisionsExcludedByConsent", consent.decisionsExcludedByConsent],
    ["decisionsRecordedAfterAsOf", source.lateDecisionIds.length],
    ["decisionsSelected", source.decisions.length],
    ["evalDroppedForPersonOverlap", evalDroppedForPersonOverlap],
    ["excludedCompanyCount", consent.excludedCompanyCount],
    [
      "files",
      sortedObject(releaseFiles.map(({ lines, path }) => [path, lines.length])),
    ],
    ["freeTextDropped", sortedObject(writer.freeTextDropped)],
    [
      "labelsExcludedByConsent",
      allLabels.filter((row) => sampleIds.has(text(row, "sample_id"))).length -
        labels.length,
    ],
    ["outcomeRowsExcludedByConsent", outcomeRowsExcludedByConsent],
    ["personCrossSplitOverlap", personCrossSplitOverlap],
    ["profilesRedacted", profilesRedacted],
    ["protectedWordingRouted", writer.protectedWording.routed],
    ["projectionVersionMismatch", projectionVersionMismatch],
    ["rootIncompleteDecisions", source.rootIncompleteDecisions],
    ["samplesExcludedByConsent", allSamples.length - samples.length],
    ["titlesGeneralized", generalized.titlesGeneralized],
    ["tuplesSuppressed", generalized.pastTitlesSuppressed],
  ]);
  const selection = sortedObject([
    ["asOf", options.asOf.toISOString()],
    ["calibrationHoldOut", "role_person_pairs"],
    ["consentRule", trainingDatasetConsentPolicyRule],
    ["consentScope", "decision_instant_and_snapshot"],
    [
      "dateCoarsening",
      { instants: "day", profileDates: "month", rolesAndCompanies: "month" },
    ],
    ["decisionActions", ["approve", "reject"]],
    ["excludedCompanyCount", consent.excludedCompanyCount],
    ["headMigration", options.schemaRevision],
    ["includedCompanyPseudonyms", includedCompanyPseudonyms],
    ["kAnonymity", { k: trainingDatasetTitleK, tuple: ["employer", "title"] }],
    ["personDisjointEval", true],
    ["acceptProjectionMismatch", options.acceptProjectionMismatch],
    ["projectionVersions", [...trainingDatasetAcceptedProjectionVersions]],
    [
      "splitRule",
      {
        by: "role",
        hash: "hmac-sha256:split",
        trainPercent: trainingDatasetTrainPercent,
      },
    ],
  ]);
  return Object.freeze({
    files: Object.freeze(releaseFiles),
    rowCounts,
    selection,
  });
}

function emitSplits(
  files: Map<string, JsonRecord[]>,
  roles: readonly Row[],
  pseudonymize: TrainingDatasetPseudonymizer,
  splitOfRole: (roleId: string) => TrainingDatasetSplit,
): void {
  files.set(
    trainingDatasetSplitsPath,
    roles.map((row) => ({
      role_id: pseudonymize("role", text(row, "id")),
      split: splitOfRole(text(row, "id")),
    })),
  );
}
