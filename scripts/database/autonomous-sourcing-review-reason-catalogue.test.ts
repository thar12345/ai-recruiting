import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingApproveReasonCodes,
  autonomousSourcingDecideOutcomes,
  autonomousSourcingRejectReasonCodes,
  autonomousSourcingReviewDecisionKinds,
  autonomousSourcingReviewDwellMaxMs,
  autonomousSourcingReviewNoteMaxLength,
  autonomousSourcingReviewNoteRequiredCodes,
  autonomousSourcingReviewQueueSorts,
  autonomousSourcingReviewReasonCodes,
  autonomousSourcingReviewUndoKinds,
  autonomousSourcingUndoOutcomes,
  autonomousSourcingUndoRefusals,
} from "@provena/domain";

/**
 * PRO-636. The quick picks of the autonomous sourcing review are written in the
 * domain package and, as SQL literals, in the decision table's CHECK and in
 * `private.autonomous_sourcing_review_picks_valid`. Nothing generates one from the
 * other, so this test reads the newest migration that defines each literal and
 * fails when it differs from the domain list or bound.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function newestMigrationContaining(
  ...needles: readonly string[]
): Promise<string> {
  const names = (await readdir(migrationsUrl))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .reverse();
  for (const name of names) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    if (needles.every((needle) => sql.includes(needle))) return sql;
  }
  throw new Error(`No migration contains ${needles.join(" and ")}.`);
}

function pickLiteral(sql: string, tag: string): readonly string[] {
  const literal = new RegExp(`\\$${tag}\\$([a-z_,]+)\\$${tag}\\$`, "u").exec(
    sql,
  );
  assert.ok(literal, `the ${tag} literal is present`);
  return literal[1]!.split(",");
}

test("the decision table's closed list is the domain's full list, in order", async () => {
  const sql = await newestMigrationContaining(
    "autonomous_sourcing_review_decisions_quick_picks_check",
    "quick_picks <@ array[",
  );
  const list =
    /autonomous_sourcing_review_decisions_quick_picks_check check \(\s*quick_picks <@ array\[([^\]]+)\]/u.exec(
      sql,
    );
  assert.ok(list, "the quick pick check is present");
  assert.deepEqual(
    Array.from(list[1]!.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!),
    [...autonomousSourcingReviewReasonCodes],
  );
});

test("the picks helper's two lists are the domain's two sides", async () => {
  const sql = await newestMigrationContaining(
    "create function private.autonomous_sourcing_review_picks_valid(",
    "$autonomous_approve_picks$",
    "$autonomous_reject_picks$",
  );
  assert.deepEqual(pickLiteral(sql, "autonomous_approve_picks"), [
    ...autonomousSourcingApproveReasonCodes,
  ]);
  assert.deepEqual(pickLiteral(sql, "autonomous_reject_picks"), [
    ...autonomousSourcingRejectReasonCodes,
  ]);
});

test("each door holds the note and dwell bounds and the note-required codes the domain names", async () => {
  const sql = await newestMigrationContaining(
    "create function private.approve_autonomous_sourcing_result(",
    "create function private.reject_autonomous_sourcing_result(",
  );
  const doors = sql
    .split(/create function private\./u)
    .filter(
      (part) =>
        part.startsWith("approve_autonomous_sourcing_result(") ||
        part.startsWith("reject_autonomous_sourcing_result("),
    );
  assert.equal(doors.length, 2);
  for (const door of doors) {
    assert.match(
      door,
      new RegExp(
        `pg_catalog\\.char_length\\(p_note\\) > ${autonomousSourcingReviewNoteMaxLength}\\b`,
        "u",
      ),
    );
    assert.match(
      door,
      new RegExp(
        `p_dwell_ms not between 0 and ${autonomousSourcingReviewDwellMaxMs}\\b`,
        "u",
      ),
    );
    for (const code of autonomousSourcingReviewNoteRequiredCodes) {
      assert.match(
        door,
        new RegExp(
          `'${code}' = any \\(p_quick_picks\\) and note_value is null`,
          "u",
        ),
      );
    }
  }
});

test("the decision table bounds the note and the dwell time as the domain does", async () => {
  const sql = await newestMigrationContaining(
    "autonomous_sourcing_review_decisions_dwell_check",
  );
  assert.match(
    sql,
    new RegExp(
      `dwell_ms is null or dwell_ms between 0 and ${autonomousSourcingReviewDwellMaxMs}\\b`,
      "u",
    ),
  );
  const foundation = await newestMigrationContaining(
    "autonomous_sourcing_review_decisions_note_check",
  );
  assert.match(
    foundation,
    new RegExp(
      `autonomous_sourcing_review_decisions_note_check check \\(\\s*note is null or pg_catalog\\.char_length\\(note\\) <= ${autonomousSourcingReviewNoteMaxLength}\\b`,
      "u",
    ),
  );
});

/**
 * PRO-796. The one-click review writes the same lists a third time: the decision kinds and the queue
 * sorts in two checks of the decision table, the bounds and the one-pick rule in the decide door, and
 * the outcomes of both doors. The newest migration that creates the doors is read, so a later change
 * to any of them must keep the domain and the database equal.
 */
async function oneClickMigration(): Promise<string> {
  return newestMigrationContaining(
    "create function private.decide_autonomous_sourcing_result(",
    "create function private.undo_autonomous_sourcing_review_decision(",
  );
}

function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`create function private.${name}(`);
  assert.ok(start >= 0, `${name} is created`);
  const open = sql.indexOf("$function$", start);
  const close = sql.indexOf("$function$", open + 1);
  assert.ok(open > start && close > open, `${name} has a body`);
  return sql.slice(open, close);
}

test("the decision table's kinds and the queue sorts are the domain's lists", async () => {
  const sql = await oneClickMigration();
  const kinds =
    /autonomous_sourcing_review_decisions_decision_check check \(\s*decision in \(([^)]+)\)\)/u.exec(
      sql,
    );
  assert.ok(kinds, "the decision check is present");
  assert.deepEqual(
    Array.from(kinds[1]!.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!),
    [...autonomousSourcingReviewDecisionKinds],
  );
  const sorts =
    /autonomous_sourcing_review_decisions_queue_sort_check check \(\s*queue_sort is null or queue_sort in \(([^)]+)\)\)/u.exec(
      sql,
    );
  assert.ok(sorts, "the queue sort check is present");
  assert.deepEqual(
    Array.from(sorts[1]!.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!),
    [...autonomousSourcingReviewQueueSorts],
  );
  for (const kind of autonomousSourcingReviewUndoKinds) {
    assert.ok(sql.includes(`'${kind}'`), `${kind} is named`);
  }
});

test("the decide door holds the bounds, the note rule and the one-pick rule the domain names", async () => {
  const door = functionBody(
    await oneClickMigration(),
    "decide_autonomous_sourcing_result",
  );
  assert.match(
    door,
    new RegExp(
      `pg_catalog\\.char_length\\(p_note\\) > ${autonomousSourcingReviewNoteMaxLength}\\b`,
      "u",
    ),
  );
  assert.match(
    door,
    new RegExp(
      `p_dwell_ms not between 0 and ${autonomousSourcingReviewDwellMaxMs}\\b`,
      "u",
    ),
  );
  for (const code of autonomousSourcingReviewNoteRequiredCodes) {
    assert.match(
      door,
      new RegExp(
        `'${code}' = any \\(p_quick_picks\\) and note_value is null`,
        "u",
      ),
    );
  }
  assert.match(
    door,
    /p_decision = 'rejected' and pg_catalog\.cardinality\(p_quick_picks\) > 1/u,
  );
  assert.match(
    door,
    /p_decision = 'rejected' and pg_catalog\.cardinality\(p_quick_picks\) = 0/u,
  );
  const sorts = /p_queue_sort not in \(([^)]+)\)/u.exec(door);
  assert.ok(sorts, "the door checks the queue sort");
  assert.deepEqual(
    Array.from(sorts[1]!.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!),
    [...autonomousSourcingReviewQueueSorts],
  );
});

test("each door answers exactly the outcomes the domain names", async () => {
  const sql = await oneClickMigration();
  const decide = functionBody(sql, "decide_autonomous_sourcing_result");
  for (const outcome of autonomousSourcingDecideOutcomes) {
    assert.ok(
      decide.includes(`'${outcome}'`),
      `the decide door answers ${outcome}`,
    );
  }
  const undo =
    functionBody(sql, "undo_autonomous_sourcing_review_decision") +
    functionBody(sql, "autonomous_sourcing_review_decision_undo_refusal");
  for (const outcome of autonomousSourcingUndoOutcomes) {
    assert.ok(
      undo.includes(`'${outcome}'`),
      `the undo door answers ${outcome}`,
    );
  }
  // Every outcome the decide door returns outright is a name the domain knows.
  for (const match of decide.matchAll(
    /return query select '([a-z_]+)'::text/gu,
  )) {
    assert.ok(
      (autonomousSourcingDecideOutcomes as readonly string[]).includes(
        match[1]!,
      ),
      `${match[1]} is a domain outcome`,
    );
  }
});

test("the undo refusals are checked in the order the domain lists them", async () => {
  const helper = functionBody(
    await oneClickMigration(),
    "autonomous_sourcing_review_decision_undo_refusal",
  );
  const positions = autonomousSourcingUndoRefusals.map((refusal) =>
    helper.indexOf(`return '${refusal}'`),
  );
  assert.ok(positions.every((position) => position >= 0));
  assert.deepEqual(
    positions,
    [...positions].sort((left, right) => left - right),
  );
});
