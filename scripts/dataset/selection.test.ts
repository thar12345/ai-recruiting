import assert from "node:assert/strict";
import test from "node:test";

import type { Client } from "pg";

import { readTrainingDatasetColumnClassification } from "./classification.js";
import {
  calibrationSamplesSql,
  classifiedSelectList,
  classifiedTable,
  compareSelectionWithLineage,
  decisionRootsSql,
  dependentRowsQuery,
  feedbackSql,
  lateDecisionsSql,
  lineageParityHolds,
  readLineageDecisionIds,
  replyLabelsSql,
  trainingDatasetQueryName,
} from "./selection.js";

const classification = readTrainingDatasetColumnClassification();

test("selects terminal decisions made and recorded by as_of, joined as the lineage door joins them", () => {
  const roots = decisionRootsSql(classification);
  assert.equal(trainingDatasetQueryName(roots), "decisions");
  assert.match(roots, /review\.occurred_at <= \$1::timestamptz/u);
  assert.match(roots, /review\.recorded_at <= \$1::timestamptz/u);
  assert.match(
    roots,
    /review\.action in \('approve'::app\.review_action, 'reject'::app\.review_action\)/u,
  );
  for (const join of [
    "result.id = review.sourcing_run_result_id",
    "result.candidacy_id = review.candidacy_id",
    "role_row.id = result.role_id",
    "run.id = result.sourcing_run_id",
    "strategy_version.id = result.strategy_version_id",
    "candidacy.id = review.candidacy_id",
  ]) {
    assert.ok(roots.includes(join), join);
    assert.ok(lateDecisionsSql.includes(join), join);
  }
  assert.match(
    roots,
    /private\.company_training_use_allowed_at\(role_row\.company_id, review\.occurred_at\)/u,
  );
  assert.match(
    roots,
    /private\.company_training_use_allowed_at\(role_row\.company_id, pg_catalog\.now\(\)\)/u,
  );
  assert.match(lateDecisionsSql, /review\.recorded_at > \$1::timestamptz/u);
});

test("reads exactly the classified columns of every table it selects", () => {
  for (const table of classification.tables) {
    const list = classifiedSelectList(table, "t");
    assert.equal(list.split(", ").length, table.columns.length, table.name);
    for (const column of table.columns) {
      assert.ok(
        list.includes(`t.${column.name}`),
        `${table.name}.${column.name}`,
      );
    }
  }
  assert.match(
    classifiedSelectList(
      classifiedTable(classification, "app.sourcing_runs"),
      "t",
    ),
    /t\.pool_as_of_date::text as pool_as_of_date/u,
  );
});

const asOf = new Date("2026-10-13T00:00:00.000Z");

test("binds exactly the parameters each dependent query names", () => {
  for (const name of [
    "prompt_versions",
    "judge_run_sources",
    "strategy_criteria",
  ]) {
    const query = dependentRowsQuery(classification, name, ["id"], asOf);
    assert.equal(query.text.includes("$2"), false, name);
    assert.deepEqual(query.values, [["id"]], name);
  }
});

test("bounds every dependent row with an instant by as_of", () => {
  for (const [name, column] of [
    ["results", "created_at"],
    ["evaluations", "created_at"],
    ["criterion_evaluations", "created_at"],
    ["criterion_corrections", "occurred_at"],
    ["state_events", "occurred_at"],
    ["submissions", "post_requested_at"],
    ["client_decisions", "occurred_at"],
    ["client_decision_corrections", "occurred_at"],
    ["reply_label_events", "occurred_at"],
    ["labels", "occurred_at"],
    ["profiles", "observed_at"],
  ] as const) {
    const query = dependentRowsQuery(classification, name, ["id"], asOf);
    assert.equal(trainingDatasetQueryName(query.text), name);
    assert.ok(query.text.includes(`t.${column} <= $2::timestamptz`), name);
    assert.deepEqual(query.values, [["id"], asOf.toISOString()], name);
  }
  assert.match(
    feedbackSql(classification),
    /t\.occurred_at <= \$3::timestamptz/u,
  );
  assert.match(
    replyLabelsSql(classification),
    /reply\.received_at <= \$2::timestamptz/u,
  );
  assert.match(
    calibrationSamplesSql(classification),
    /t\.drawn_at <= \$1::timestamptz/u,
  );
  for (const name of [
    "state_events",
    "submissions",
    "client_decisions",
    "client_decision_corrections",
    "reply_label_events",
    "labels",
  ]) {
    assert.match(
      dependentRowsQuery(classification, name, [], asOf).text,
      /private\.company_training_use_allowed_at\(/u,
      name,
    );
  }
});

test("reports both directions of a parity difference with the lineage door", () => {
  const exact = compareSelectionWithLineage(["a", "b"], ["c"], ["a", "b", "c"]);
  assert.equal(lineageParityHolds(exact), true);
  assert.deepEqual(exact, {
    lineageDecisions: 3,
    missingFromSelection: 0,
    recordedAfterAsOf: 1,
    selectedDecisions: 2,
    unknownToLineage: 0,
  });
  const missing = compareSelectionWithLineage(["a"], [], ["a", "b"]);
  assert.equal(missing.missingFromSelection, 1);
  assert.equal(lineageParityHolds(missing), false);
  const unknown = compareSelectionWithLineage(["a", "z"], ["y"], ["a"]);
  assert.equal(unknown.unknownToLineage, 2);
  assert.equal(lineageParityHolds(unknown), false);
});

test("pages the lineage door per Company and stops past as_of", async () => {
  const calls: unknown[][] = [];
  const pages = new Map<
    string,
    { review_action_id: string; decided_by_as_of: boolean }[]
  >([
    [
      "company-a:null",
      [
        { decided_by_as_of: true, review_action_id: "a1" },
        { decided_by_as_of: false, review_action_id: "a2" },
      ],
    ],
    ["company-b:null", []],
  ]);
  const client = {
    query: (async (text: string, values: unknown[] = []) => {
      const name = trainingDatasetQueryName(text);
      if (name === "lineage_companies") {
        return { rows: [{ id: "company-a" }, { id: "company-b" }] };
      }
      assert.equal(name, "lineage_page");
      calls.push(values);
      return {
        rows: pages.get(`${String(values[0])}:${String(values[1])}`) ?? [],
      };
    }) as unknown as Client["query"],
  };
  const asOf = new Date("2026-10-12T12:00:00.000Z");
  assert.deepEqual(await readLineageDecisionIds(client, asOf), ["a1"]);
  assert.deepEqual(calls, [
    ["company-a", null, asOf.toISOString()],
    ["company-b", null, asOf.toISOString()],
  ]);
});
