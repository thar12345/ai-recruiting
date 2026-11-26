import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingApproveReasonCodes,
  autonomousSourcingRejectReasonCodes,
  autonomousSourcingReviewDwellMaxMs,
  autonomousSourcingReviewNoteMaxLength,
  autonomousSourcingReviewNoteRequiredCodes,
  autonomousSourcingReviewReasonCodes,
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
