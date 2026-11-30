import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  outcomeEmployerStatuses,
  outcomeEventShapes,
  outcomeEventSourceKinds,
  outcomeFoundPaths,
  outcomeFoundSourceGroups,
  outcomeMarketSignalKindsMaximum,
  outcomePipelineStateMapping,
  outcomePipelineStates,
  outcomeProjectionCursorKinds,
  outcomeProjectionRuleVersion,
  outcomeProjectionScanLimitMaximum,
  outcomeProjectOutcomes,
  outcomeReasonCodePattern,
  outcomeReasonCodesMaximum,
  outcomeReasonLists,
  outcomeRestampKinds,
  outcomeRestampOutcomes,
  outcomeRestampScanLimitMaximum,
  outcomeTrainingUses,
} from "@provena/domain";

/**
 * PRO-766. The outcome record's vocabularies are written in the domain package and as literals in its
 * migration: the nine source kinds and the two restamp walks, the stages, outcomes and reason lists each
 * source can produce, the pipeline states and the stage each gives, the pattern a reason code must match and
 * how many are kept, the found paths, employer statuses and training uses, and what each door answers and
 * accepts. Nothing generates one from the other, so this test reads the migration and fails when a literal
 * differs from the domain value. It also fails when a helper could read free text, so a note, a reply body, a
 * label or a model's reason cannot reach an event.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function outcomeMigration(): Promise<string> {
  const name = (await readdir(migrationsUrl))
    .filter((entry) =>
      entry.endsWith("_talent_intelligence_outcome_events.sql"),
    )
    .sort()
    .at(-1);
  assert.ok(name, "the outcome events migration exists");
  return readFile(new URL(name, migrationsUrl), "utf8");
}

/** The body of a function, from its `create function` to its closing `$function$`. */
function functionBody(sql: string, name: string): string {
  const start = sql.search(
    new RegExp(`create function private\\.${name}\\(`, "u"),
  );
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

function quotedWords(text: string): string[] {
  return [...text.matchAll(/'([a-z_]+)'/gu)].map((match) => match[1]!);
}

/** The words of the list a named constraint checks a column against. */
function constraintList(sql: string, name: string): string[] {
  const at = sql.indexOf(`constraint ${name} check`);
  assert.notEqual(at, -1, `${name} exists`);
  const open = sql.indexOf("(", sql.indexOf(" in (", at));
  const close = sql.indexOf(")", open);
  return quotedWords(sql.slice(open, close));
}

/** The tuples of a `values` list: each row's quoted words and nulls. */
function valueRows(text: string): (string | null)[][] {
  return [
    ...text.matchAll(/\(((?:'[a-z_]+'|null)(?:, (?:'[a-z_]+'|null))*)\)/gu),
  ].map((match) =>
    match[1]!
      .split(", ")
      .map((cell) => (cell === "null" ? null : cell.slice(1, -1))),
  );
}

function commentedOutcomes(sql: string, signature: string): string[] {
  const comment = sql.slice(
    sql.indexOf(`comment on function private.${signature} is`),
  );
  const start = comment.indexOf("Outcomes: ") + 10;
  assert.ok(start > 10, `${signature} names its outcomes`);
  return comment.slice(start, comment.indexOf(".", start)).split(", ");
}

test("the source kinds are the same list in every check, the cursor seeds and the doors", async () => {
  const sql = await outcomeMigration();
  const sources = [...outcomeEventSourceKinds];
  assert.deepEqual(
    constraintList(sql, "outcome_events_source_kind_check"),
    sources,
  );
  assert.deepEqual(
    constraintList(sql, "outcome_events_supersedes_kind_check"),
    sources,
  );
  assert.deepEqual(
    constraintList(sql, "outcome_projection_cursors_kind_check"),
    [...outcomeProjectionCursorKinds],
  );
  const seeds = sql.slice(
    sql.indexOf("insert into app.outcome_projection_cursors"),
    sql.indexOf("-- 3. Row level security"),
  );
  assert.deepEqual(quotedWords(seeds), [...outcomeProjectionCursorKinds]);
  const project = functionBody(sql, "project_outcome_events");
  const guard = project.slice(
    project.indexOf("p_source_kind <> all (array["),
    project.indexOf("])", project.indexOf("p_source_kind <> all (array[")),
  );
  assert.deepEqual(quotedWords(guard), sources);
  const restamp = functionBody(sql, "restamp_outcome_events");
  const restampGuard = restamp.slice(
    restamp.indexOf("p_kind <> all (array["),
    restamp.indexOf("])", restamp.indexOf("p_kind <> all (array[")),
  );
  assert.deepEqual(quotedWords(restampGuard), [...outcomeRestampKinds]);
});

test("each source has a window branch, a row branch and a row helper of its own", async () => {
  const sql = await outcomeMigration();
  const window = functionBody(sql, "outcome_event_scan_window");
  const rows = functionBody(sql, "outcome_event_rows");
  for (const kind of outcomeEventSourceKinds) {
    assert.equal(
      window.split(`p_source_kind = '${kind}'`).length - 1,
      1,
      `${kind} has one window branch`,
    );
    assert.equal(
      rows.split(`p_source_kind = '${kind}'`).length - 1,
      1,
      `${kind} has one row branch`,
    );
    assert.ok(
      rows.includes(`private.outcome_event_rows_${kind}(p_ids)`),
      `${kind} dispatches to its helper`,
    );
    functionBody(sql, `outcome_event_rows_${kind}`);
  }
});

test("the lists, paths, statuses and flags are the domain's", async () => {
  const sql = await outcomeMigration();
  assert.deepEqual(constraintList(sql, "outcome_events_reason_list_check"), [
    ...outcomeReasonLists,
  ]);
  assert.deepEqual(constraintList(sql, "outcome_events_found_path_check"), [
    ...outcomeFoundPaths,
  ]);
  assert.deepEqual(
    constraintList(sql, "outcome_events_employer_status_check"),
    [...outcomeEmployerStatuses],
  );
  assert.deepEqual(constraintList(sql, "outcome_events_training_use_check"), [
    ...outcomeTrainingUses,
  ]);
  assert.deepEqual(
    constraintList(sql, "outcome_events_found_source_group_check"),
    [...outcomeFoundSourceGroups],
  );
  assert.match(
    sql,
    new RegExp(
      `constraint outcome_events_projection_version_check check \\(projection_version = ${outcomeProjectionRuleVersion}\\)`,
      "u",
    ),
  );
  assert.match(
    sql,
    new RegExp(
      `cardinality\\(found_market_signal_kinds\\) <= ${outcomeMarketSignalKindsMaximum}\\)`,
      "u",
    ),
  );
  assert.match(
    functionBody(sql, "outcome_event_found_via"),
    new RegExp(
      `\\(search_row\\.market_signal_kinds\\)\\[1:${outcomeMarketSignalKindsMaximum}\\]`,
      "u",
    ),
  );
});

test("every shape the helper accepts is a shape the domain names, and the other way round", async () => {
  const sql = await outcomeMigration();
  const body = functionBody(sql, "outcome_event_shape_is_known");
  const accepted = valueRows(body.slice(body.indexOf("from (values")));
  const expected = outcomeEventShapes.flatMap((shape) =>
    shape.reasonLists.map((list) => [
      shape.sourceKind,
      shape.stage,
      shape.outcome,
      list,
    ]),
  );
  assert.ok(accepted.length > 30, "the helper lists its shapes");
  assert.deepEqual(accepted, expected);
  assert.equal(
    new Set(accepted.map((row) => row.join("/"))).size,
    accepted.length,
  );
});

test("the pipeline states that become an event, and the stage each gives, are the domain's", async () => {
  const sql = await outcomeMigration();
  const body = functionBody(sql, "outcome_event_rows_candidate_state_event");
  const mapping = valueRows(body.slice(body.indexOf("join (values")));
  assert.equal(mapping.length, 10);
  assert.deepEqual(
    mapping,
    outcomePipelineStates.map((state) => [
      state,
      outcomePipelineStateMapping[state].stage,
      outcomePipelineStateMapping[state].outcome,
    ]),
  );
  assert.ok(
    sql.includes(
      "enumlabel in ('published', 'in_sequence', 'submitted', 'introduced', 'scheduled',",
    ),
    "the reliance check names the mapped states",
  );
});

test("a reason code has the pattern and the count the domain says, in every place the migration states them", async () => {
  const sql = await outcomeMigration();
  const pattern = `'${outcomeReasonCodePattern.source}'`;
  assert.equal(pattern, "'^[A-Za-z0-9_:.-]{1,100}$'");
  for (const name of [
    "outcome_event_reason_codes_are_valid",
    "outcome_event_valid_codes",
  ]) {
    assert.ok(
      functionBody(sql, name).includes(pattern),
      `${name} uses the pattern`,
    );
  }
  assert.ok(
    functionBody(sql, "outcome_event_reason_codes_are_valid").includes(
      `cardinality(p_codes) <= ${outcomeReasonCodesMaximum}`,
    ),
  );
  assert.ok(
    functionBody(sql, "outcome_event_valid_codes").includes(
      `limit ${outcomeReasonCodesMaximum}`,
    ),
  );
});

test("each door answers the outcomes and accepts the windows the domain names", async () => {
  const sql = await outcomeMigration();
  assert.deepEqual(
    commentedOutcomes(sql, "project_outcome_events(text, integer)"),
    [...outcomeProjectOutcomes],
  );
  assert.deepEqual(
    commentedOutcomes(sql, "restamp_outcome_events(text, integer)"),
    [...outcomeRestampOutcomes],
  );
  const project = functionBody(sql, "project_outcome_events");
  for (const outcome of outcomeProjectOutcomes) {
    assert.ok(project.includes(`'${outcome}'::text`), `${outcome} is answered`);
  }
  assert.ok(
    project.includes(
      `p_scan_limit not between 1 and ${outcomeProjectionScanLimitMaximum}`,
    ),
  );
  const restamp = functionBody(sql, "restamp_outcome_events");
  for (const outcome of outcomeRestampOutcomes) {
    assert.ok(restamp.includes(`'${outcome}'::text`), `${outcome} is answered`);
  }
  assert.ok(
    restamp.includes(
      `p_scan_limit not between 1 and ${outcomeRestampScanLimitMaximum}`,
    ),
  );
});

test("a walk takes its window by primary key first, from a cursor kept in the database", async () => {
  const sql = await outcomeMigration();
  const window = functionBody(sql, "outcome_event_scan_window");
  const zero =
    "coalesce(p_after, '00000000-0000-0000-0000-000000000000'::uuid)";
  assert.equal(window.split(zero).length - 1, outcomeEventSourceKinds.length);
  assert.ok(!window.includes("is null or"), "no is-null form of the cursor");
  for (const name of ["project_outcome_events", "restamp_outcome_events"]) {
    const body = functionBody(sql, name);
    assert.ok(
      body.includes("for update skip locked"),
      `${name} takes its cursor with skip locked`,
    );
    assert.ok(
      body.includes("update app.outcome_projection_cursors"),
      `${name} keeps its cursor`,
    );
  }
  const restamp = functionBody(sql, "restamp_outcome_events");
  assert.equal(
    restamp.split(zero.replace("p_after", "cursor_after")).length - 1,
    2,
  );
  assert.ok(
    restamp.includes("for update skip locked);"),
    "restamp takes the rows it changes with skip locked",
  );
  assert.ok(
    restamp.includes("skipped_count"),
    "restamp reports the rows it skipped",
  );
});

test("no helper reads free text, a label or an enum type", async () => {
  const sql = await outcomeMigration();
  const names = [
    "outcome_event_rows_autonomous_judgement",
    "outcome_event_rows_chat_run_result",
    "outcome_event_rows_autonomous_review_decision",
    "outcome_event_rows_chat_review_action",
    "outcome_event_rows_candidate_state_event",
    "outcome_event_rows_reply_label_event",
    "outcome_event_rows_triage_close_feedback",
    "outcome_event_rows_submission_decision",
    "outcome_event_rows_submission_decision_correction",
    "outcome_event_json_codes",
    "outcome_event_rejection_codes",
    "outcome_event_employer_at",
    "outcome_event_found_via",
    "project_outcome_events",
    "restamp_outcome_events",
  ];
  const forbidden =
    /\b(?:reason_text|note_text|body_text|source_text|display_text|subject|headline|full_name|sourceText|reasonLabels)\b|\.note\b|\.reason\b|'(?:note|text|label|labels|reasonLabels|sourceText)'|::app\./u;
  for (const name of names) {
    const code = functionBody(sql, name).replace(/--.*$/gmu, "");
    assert.doesNotMatch(code, forbidden, `${name} reads no free text`);
  }
  const quoted = [
    ...functionBody(sql, "outcome_event_rows_chat_review_action").matchAll(
      /structured_feedback_json -> '([A-Za-z]+)'/gu,
    ),
  ].map((match) => match[1]);
  assert.deepEqual(quoted, ["tags"]);
  assert.deepEqual(
    [
      ...functionBody(sql, "outcome_event_rejection_codes").matchAll(
        /p_snapshot -> '([A-Za-z]+)'/gu,
      ),
    ].map((match) => match[1]),
    ["schemaVersion", "reasons", "reasons"],
  );
  assert.deepEqual(
    [
      ...functionBody(sql, "outcome_event_rows_triage_close_feedback").matchAll(
        /structured_feedback_json -> '([A-Za-z]+)'/gu,
      ),
    ].map((match) => match[1]),
    ["chips"],
  );
  assert.deepEqual(
    [
      ...functionBody(sql, "outcome_event_rows_submission_decision").matchAll(
        /structured_feedback_json -> '([A-Za-z]+)'/gu,
      ),
    ].map((match) => match[1]),
    ["reasonCodes"],
  );
});

test("an event holds the ids of a person, Role and Company without a foreign key, and the doors take the locks the record relies on", async () => {
  const sql = await outcomeMigration();
  const table = sql.slice(
    sql.indexOf("create table app.outcome_events ("),
    sql.indexOf("comment on table app.outcome_events"),
  );
  assert.deepEqual(
    [...table.matchAll(/references (app\.[a-z_]+)/gu)].map((match) => match[1]),
    ["app.outcome_events"],
  );
  assert.ok(
    functionBody(sql, "project_outcome_events").includes(
      "pg_catalog.pg_advisory_xact_lock(\n    pg_catalog.hashtextextended('outcome-events-projection', 0))",
    ),
    "every walk takes one advisory lock before it inserts",
  );
  const detach = functionBody(sql, "detach_person_from_outcome_events");
  const cursorLock = detach.slice(
    detach.indexOf("from app.outcome_projection_cursors"),
    detach.indexOf("for update;"),
  );
  assert.deepEqual(
    quotedWords(cursorLock).sort(),
    [...outcomeEventSourceKinds].sort(),
    "the erasure door takes every source cursor",
  );
  assert.ok(cursorLock.includes("order by cursor_row.source_kind"));
  assert.ok(
    detach.indexOf("for update;") < detach.indexOf("with locked as"),
    "the cursor rows come before the person's events",
  );
});
