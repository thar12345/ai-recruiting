import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingPersonaRewriteReasonCodes,
  autonomousSourcingPersonaRunFeedbackOutcomes,
  autonomousSourcingPersonaSearchPlanLoadOutcomes,
  autonomousSourcingReviewReasonCodes,
  autonomousSourcingRolePersonaStatKeys,
  autonomousSourcingRolePersonaStatsOutcomes,
  autonomousSourcingRolePersonaUpkeepActions,
  autonomousSourcingRolePersonaUpkeepDecisions,
  autonomousSourcingRolePersonaUpkeepOutcomes,
  autonomousSourcingRolePersonaUpkeepReasons,
  autonomousSourcingRolePersonaUpkeepRunOutcomes,
  autonomousSourcingRolePersonaUpkeepRunTriggers,
  autonomousSourcingRolePersonaUpkeepTriggerByReason,
} from "@provena/domain";

/**
 * PRO-786. The persona upkeep's vocabulary is written in the domain package and again in the CHECKs,
 * helpers and doors of its migration. Nothing generates one from the other, so this test reads the
 * newest migration that defines each and fails when it differs from the domain value. It also fails
 * when a threshold of the upkeep is written as a number instead of read from the cycle's pinned
 * policy row, and when the plan's load door, which the migration replaces whole, loses a term the
 * body before it had.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function migrationsContaining(
  ...needles: readonly string[]
): Promise<readonly string[]> {
  const names = (await readdir(migrationsUrl))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .reverse();
  const found: string[] = [];
  for (const name of names) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    if (needles.every((needle) => sql.includes(needle))) found.push(sql);
  }
  return found;
}

async function newestMigrationContaining(
  ...needles: readonly string[]
): Promise<string> {
  const [newest] = await migrationsContaining(...needles);
  if (newest === undefined) {
    throw new Error(`No migration contains ${needles.join(" and ")}.`);
  }
  return newest;
}

const migration = () =>
  newestMigrationContaining(
    "create function private.apply_autonomous_sourcing_role_persona_upkeep(",
  );

/** The quoted words between the bracket or parenthesis that follows `anchor` and its closing mate. */
function literalsAfter(sql: string, anchor: string): readonly string[] {
  const start = sql.indexOf(anchor);
  assert.notEqual(start, -1, `${anchor} is present`);
  const open = start + anchor.length - 1;
  const closing = sql[open] === "[" ? "]" : ")";
  const close = sql.indexOf(closing, open);
  return Array.from(
    sql.slice(open, close).matchAll(/'([a-z_]+)'/gu),
    (match) => match[1]!,
  );
}

/** The text of one function: from its create statement to the end of its body. */
function functionBody(sql: string, name: string): string {
  const start = sql.search(
    new RegExp(`create (?:or replace )?function ${name}\\(`, "u"),
  );
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("as $function$", start));
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

/** The outcomes a door answers with: every `return query select '<outcome>'::text`. */
function returnedOutcomes(body: string): readonly string[] {
  return Array.from(
    new Set(
      Array.from(
        body.matchAll(/return query select '([a-z_]+)'::text/gu),
        (match) => match[1]!,
      ),
    ),
  );
}

/** The outcomes a door's comment lists after "outcomes:", without remarks in parentheses. */
function commentedOutcomes(sql: string, signature: string): readonly string[] {
  const start = sql.indexOf(`comment on function ${signature} is`);
  assert.notEqual(start, -1, `${signature} has a comment`);
  const text = sql.slice(start, sql.indexOf("';", start));
  const list = /outcomes: ([^.]+)\./u.exec(text)?.[1];
  assert.ok(list, `${signature} lists its outcomes`);
  return list
    .replace(/\([^)]*\)/gu, "")
    .split(",")
    .map((word) => word.trim());
}

const sorted = (values: readonly string[]) => [...values].sort();

test("an upkeep has exactly the domain's decisions, reasons, run triggers and run outcomes, in order", async () => {
  const sql = await migration();
  assert.deepEqual(
    literalsAfter(
      sql,
      "autonomous_sourcing_persona_upkeeps_decision_check check (\n    decision in (",
    ),
    [...autonomousSourcingRolePersonaUpkeepDecisions],
  );
  assert.deepEqual(literalsAfter(sql, "reasons <@ array["), [
    ...autonomousSourcingRolePersonaUpkeepReasons,
  ]);
  assert.deepEqual(literalsAfter(sql, "run_trigger in ("), [
    ...autonomousSourcingRolePersonaUpkeepRunTriggers,
  ]);
  assert.deepEqual(
    literalsAfter(sql, "run_outcome is null or run_outcome in ("),
    [...autonomousSourcingRolePersonaUpkeepRunOutcomes],
  );
});

test("a persona of an upkeep has exactly the domain's actions, rewrite codes and quick picks", async () => {
  const sql = await migration();
  assert.deepEqual(
    literalsAfter(
      sql,
      "autonomous_sourcing_persona_upkeep_personas_action_check check (\n    action in (",
    ),
    [...autonomousSourcingRolePersonaUpkeepActions],
  );
  assert.deepEqual(literalsAfter(sql, "cluster_codes <@ array["), [
    ...autonomousSourcingPersonaRewriteReasonCodes,
  ]);
  assert.deepEqual(
    literalsAfter(
      functionBody(sql, "private.autonomous_sourcing_role_persona_clusters"),
      "unnest(\n      array[",
    ),
    [...autonomousSourcingPersonaRewriteReasonCodes],
  );
  assert.deepEqual(
    literalsAfter(
      functionBody(
        sql,
        "private.autonomous_sourcing_reject_reason_counts_are_valid",
      ),
      "entry.key <> all (array[",
    ),
    [...autonomousSourcingReviewReasonCodes],
  );
});

test("the nine numbers of the stats helper are the domain's stat keys", async () => {
  const sql = await migration();
  const body = functionBody(
    sql,
    "private.autonomous_sourcing_role_persona_version_stats",
  );
  const columns = (/returns table \(([^)]*)\)/u.exec(body)?.[1] ?? "")
    .split(",")
    .map((column) => column.trim().split(" ")[0]!)
    .filter((name) => name !== "persona_id" && name !== "persona_version_id");
  assert.deepEqual(columns.slice(0, 9), [
    "found",
    "code_passed",
    "strong",
    "maybe",
    "no",
    "approved",
    "rejected",
    "sample_approved",
    "sample_rejected",
  ]);
  assert.deepEqual(
    autonomousSourcingRolePersonaStatKeys.map((key) =>
      key.replace(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`),
    ),
    columns.slice(0, 9),
  );
  const feedback = functionBody(
    sql,
    "private.load_autonomous_sourcing_persona_run_feedback",
  );
  for (const key of autonomousSourcingRolePersonaStatKeys) {
    assert.ok(feedback.includes(`'${key}'`), `the feedback door names ${key}`);
  }
});

test("the three doors answer exactly the domain's outcomes, in their bodies and their comments", async () => {
  const sql = await migration();
  for (const [name, domain] of [
    [
      "private.apply_autonomous_sourcing_role_persona_upkeep",
      autonomousSourcingRolePersonaUpkeepOutcomes,
    ],
    [
      "private.load_autonomous_sourcing_persona_run_feedback",
      autonomousSourcingPersonaRunFeedbackOutcomes,
    ],
    [
      "private.load_autonomous_sourcing_role_persona_stats",
      autonomousSourcingRolePersonaStatsOutcomes,
    ],
  ] as const) {
    assert.deepEqual(
      sorted(returnedOutcomes(functionBody(sql, name))),
      sorted(domain),
      `${name} answers the domain's outcomes`,
    );
  }
  assert.deepEqual(
    sorted(
      commentedOutcomes(
        sql,
        "private.apply_autonomous_sourcing_role_persona_upkeep(uuid, uuid)",
      ),
    ),
    sorted(autonomousSourcingRolePersonaUpkeepOutcomes),
  );
  assert.deepEqual(
    sorted(
      commentedOutcomes(
        sql,
        "private.load_autonomous_sourcing_persona_run_feedback(uuid)",
      ),
    ),
    sorted(autonomousSourcingPersonaRunFeedbackOutcomes),
  );
  assert.deepEqual(
    sorted(
      commentedOutcomes(
        sql,
        "private.load_autonomous_sourcing_role_persona_stats(uuid, uuid, uuid)",
      ),
    ),
    sorted(autonomousSourcingRolePersonaStatsOutcomes),
  );
});

test("the run trigger helper holds the domain's precedence and map", async () => {
  const sql = await migration();
  const body = functionBody(
    sql,
    "private.autonomous_sourcing_role_persona_upkeep_trigger",
  );
  assert.deepEqual(literalsAfter(body, "unnest(array["), [
    ...autonomousSourcingRolePersonaUpkeepReasons,
  ]);
  const pairs = Object.fromEntries(
    Array.from(
      body.matchAll(/when '([a-z_]+)' then '([a-z_]+)'/gu),
      (match) => [match[1]!, match[2]!],
    ),
  );
  assert.deepEqual(pairs, autonomousSourcingRolePersonaUpkeepTriggerByReason);
});

test("the upkeep reads every threshold from the cycle's pinned policy and writes none as a number", async () => {
  const sql = await migration();
  const upkeep = functionBody(
    sql,
    "private.apply_autonomous_sourcing_role_persona_upkeep",
  );
  const retire = functionBody(
    sql,
    "private.retire_low_approval_autonomous_sourcing_role_personas",
  );
  assert.ok(
    upkeep.includes("cycle_record.policy_version_id") &&
      retire.includes("cycle_record.policy_version_id"),
    "both read the policy row the cycle pinned",
  );
  for (const column of [
    "persona_rewrite_min_rejects",
    "persona_rewrite_share_percent",
    "persona_company_pool",
  ]) {
    assert.ok(
      upkeep.includes(`policy_record.${column}`),
      `the upkeep reads ${column} from the policy row`,
    );
  }
  for (const column of [
    "persona_retire_min_decisions",
    "persona_retire_max_approval_percent",
  ]) {
    assert.ok(
      retire.includes(`policy_record.${column}`),
      `the retirement reads ${column} from the policy row`,
    );
  }
  // Only 0, 1 and the percent scale may be a bare number in either body. A threshold written as a
  // number would keep working after an operator changed the setting, and ignore the change.
  for (const body of [upkeep, retire]) {
    const code = body.replace(/--[^\n]*/gu, "").replace(/'[^']*'/gu, "''");
    const numbers = new Set(
      Array.from(code.matchAll(/(?<![\w.])\d+(?![\w.])/gu), (m) => m[0]),
    );
    for (const number of numbers) {
      assert.ok(
        ["0", "1", "100"].includes(number),
        `a bare ${number} is not a threshold`,
      );
    }
  }
});

test("the replaced load door keeps every term of the body before it and adds the exhausted key", async () => {
  const definitions = await migrationsContaining(
    "function private.load_autonomous_sourcing_persona_search_plan_inputs(",
  );
  assert.ok(
    definitions.length >= 2,
    "the load door is replaced after the plan",
  );
  const bodyOf = (sql: string) =>
    functionBody(
      sql,
      "private.load_autonomous_sourcing_persona_search_plan_inputs",
    );
  const newest = bodyOf(definitions[0]!);
  const before = bodyOf(definitions[1]!);
  const terms = (body: string) =>
    new Set(
      Array.from(
        body.matchAll(/(?:app\.[a-z_]+|private\.[a-z_]+\(|'[A-Za-z]+',)/gu),
        (match) => match[0],
      ),
    );
  assert.ok(terms(before).size >= 20, "the earlier body has its terms");
  for (const term of terms(before)) {
    assert.ok(newest.includes(term), `the newest body keeps ${term}`);
  }
  assert.ok(
    newest.includes("'exhausted'") &&
      newest.includes("persona_row.exhausted_version_id") &&
      !before.includes("'exhausted'"),
    "the newest body adds the exhausted key",
  );
  assert.deepEqual(
    sorted(returnedOutcomes(newest)),
    sorted(autonomousSourcingPersonaSearchPlanLoadOutcomes),
  );
  assert.deepEqual(
    sorted(returnedOutcomes(newest)),
    sorted(returnedOutcomes(before)),
    "its outcomes did not change",
  );
});

test("the upkeep reaches the writer only through the writer's own request door", async () => {
  const sql = await migration();
  const body = functionBody(
    sql,
    "private.apply_autonomous_sourcing_role_persona_upkeep",
  );
  assert.ok(
    body.includes("private.request_autonomous_sourcing_persona_writing("),
  );
  assert.ok(
    !/insert into app\.(?:outbox_events|job_runs|autonomous_sourcing_persona_runs)/u.test(
      body,
    ),
    "the upkeep writes no run, job run or outbox row itself",
  );
});
