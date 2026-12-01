import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingReviewQueueDecidedLimit,
  autonomousSourcingReviewQueueFoundByKinds,
  autonomousSourcingReviewQueueGroups,
  autonomousSourcingReviewQueueOutcomes,
  autonomousSourcingReviewQueuePageOffsetMaximum,
  autonomousSourcingReviewQueuePageSizeMaximum,
  autonomousSourcingReviewQueueReadingBases,
  autonomousSourcingReviewQueueSearchScopes,
  autonomousSourcingReviewQueueSignalsPerCard,
  autonomousSourcingReviewQueueSorts,
} from "@provena/domain";

/**
 * PRO-795. The role review queue's outcomes, groups, sorts, page limits, found-by kinds, search
 * scopes and reading bases are written in the domain package and as literals in the door's
 * migration and in the migrations that store them. Nothing generates one from the other, so this
 * test reads the migrations and fails when a literal differs from the domain value.
 */

const migrations = new URL("../../supabase/migrations/", import.meta.url);

async function migration(suffix: string): Promise<string> {
  const names = (await readdir(migrations)).filter((entry) =>
    entry.endsWith(suffix),
  );
  assert.equal(names.length, 1, `${suffix} is one migration`);
  return readFile(new URL(names[0]!, migrations), "utf8");
}

function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`create function private.${name}(`);
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("as $function$", start));
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

function quoted(list: string): string[] {
  return Array.from(list.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!);
}

const doorName = "load_autonomous_sourcing_role_review_queue";

async function door(): Promise<string> {
  return functionBody(
    await migration("_autonomous_sourcing_role_review_queue.sql"),
    doorName,
  );
}

test("the door answers exactly the domain's outcomes", async () => {
  const outcomes = new Set(
    Array.from(
      (await door()).matchAll(/return query select '([a-z_]+)'::text/gu),
      (match) => match[1]!,
    ),
  );
  assert.deepEqual(
    [...outcomes].sort(),
    [...autonomousSourcingReviewQueueOutcomes].sort(),
  );
});

test("the door's sorts, groups and limits are the domain's", async () => {
  const body = await door();
  const sorts = /p_sort not in \(([^)]+)\)/u.exec(body)?.[1];
  assert.ok(sorts, "the sort check is present");
  assert.deepEqual(quoted(sorts), [...autonomousSourcingReviewQueueSorts]);

  const groups = /case page_row\."groupRank"([\s\S]*?) end,/u.exec(body)?.[1];
  assert.ok(groups, "the group case is present");
  assert.deepEqual(quoted(groups), [...autonomousSourcingReviewQueueGroups]);

  assert.match(
    body,
    new RegExp(
      `p_page_size not between 1 and ${autonomousSourcingReviewQueuePageSizeMaximum}\\b`,
      "u",
    ),
  );
  assert.match(
    body,
    new RegExp(
      `p_page_offset not between 0 and ${autonomousSourcingReviewQueuePageOffsetMaximum}\\b`,
      "u",
    ),
  );
  assert.match(
    body,
    new RegExp(
      `limit ${autonomousSourcingReviewQueueDecidedLimit}\\s*\\)`,
      "u",
    ),
  );
  assert.match(
    body,
    new RegExp(
      `market_company_live_signals_json\\(market_row\\.id, ${autonomousSourcingReviewQueueSignalsPerCard}\\)`,
      "u",
    ),
  );
});

test("the groups are the entries' ranks, in the same order", async () => {
  const body = functionBody(
    await migration("_autonomous_sourcing_role_review_queue.sql"),
    "autonomous_sourcing_role_review_queue_entries",
  );
  // 3 for a drawn rejection, 1 for strong, 2 for the rest, so rank n is group n of the domain's list.
  assert.match(
    body,
    /case when result_row\.reject_sample then 3\s+when judgement_row\.verdict = 'strong' then 1\s+else 2 end/u,
  );
  assert.deepEqual(
    [...autonomousSourcingReviewQueueGroups],
    ["strong", "maybe", "second_look"],
  );
});

test("the found-by kinds are the domain's", async () => {
  const kinds = new Set(
    Array.from(
      (await door()).matchAll(/'kind', '([a-z_]+)'/gu),
      (match) => match[1]!,
    ),
  );
  assert.deepEqual(
    [...kinds].sort(),
    [...autonomousSourcingReviewQueueFoundByKinds].sort(),
  );
});

test("the search scopes the persona searches store are the domain's, and the door reads the company one", async () => {
  const plan = await migration("_autonomous_sourcing_persona_search_plan.sql");
  const scopes = /scope in \(([^)]+)\) and \(scope = 'company'\)/u.exec(
    plan,
  )?.[1];
  assert.ok(scopes, "the scope check is present");
  assert.deepEqual(quoted(scopes), [
    ...autonomousSourcingReviewQueueSearchScopes,
  ]);
  assert.match(await door(), /persona_search_row\.scope = 'company'/u);
});

test("the reading bases the fit judgement stores are the domain's, and an older judgement states", async () => {
  const fit = await migration("_autonomous_sourcing_fit_judge.sql");
  const bases = /\(must_have\.entry ->> 'basis'\) in \(([^)]+)\)/u.exec(
    fit,
  )?.[1];
  assert.ok(bases, "the basis check is present");
  assert.deepEqual(quoted(bases), [
    ...autonomousSourcingReviewQueueReadingBases,
  ]);
  assert.match(await door(), /'basis', 'stated'/u);
});

test("the door recheck, undo and willingness calls are the ones its contract names, and it writes nothing", async () => {
  const body = await door();
  for (const call of [
    "private.autonomous_sourcing_role_review_queue_entries(",
    "private.load_autonomous_sourcing_move_reads(",
    "private.autonomous_sourcing_review_decision_undo_refusal(",
    "private.autonomous_sourcing_review_decision_is_answer(",
    "private.current_autonomous_sourcing_policy(",
  ]) {
    assert.ok(body.includes(call), `the door calls ${call}`);
  }
  assert.match(body, /policy_record\.review_undo_hours/u);
  assert.match(body, /policy_record\.move_read_enabled/u);
  assert.doesNotMatch(body, /\b(insert|update|delete|truncate)\b/iu);

  const entries = functionBody(
    await migration("_autonomous_sourcing_role_review_queue.sql"),
    "autonomous_sourcing_role_review_queue_entries",
  );
  for (const call of [
    "private.autonomous_sourcing_result_reviewable(",
    "private.find_person_suppression(",
    "private.autonomous_sourcing_undone_candidacy(",
    "private.autonomous_sourcing_review_queue_employer_excluded(",
    "private.autonomous_sourcing_review_decision_is_answer(",
  ]) {
    assert.ok(entries.includes(call), `the entries call ${call}`);
  }
  assert.doesNotMatch(entries, /\b(insert|update|delete|truncate)\b/iu);

  const excluded = functionBody(
    await migration("_autonomous_sourcing_role_review_queue.sql"),
    "autonomous_sourcing_review_queue_employer_excluded",
  );
  for (const call of [
    "private.autonomous_sourcing_target_is_excluded(",
    "private.autonomous_sourcing_role_blocked_employers(",
    "private.autonomous_sourcing_exclusion_matches(",
    "private.autonomous_sourcing_employer_state(",
  ]) {
    assert.ok(excluded.includes(call), `the exclusion helper calls ${call}`);
  }
});
