import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingAdvanceDefaults,
  autonomousSourcingAdvanceOutcomes,
  autonomousSourcingAdvanceRanges,
  autonomousSourcingAdvanceWaitStates,
  autonomousSourcingCycleTriggers,
  autonomousSourcingLearningTriggerDefaults,
  autonomousSourcingOverridablePauseReasons,
  autonomousSourcingPauseReasons,
  autonomousSourcingRunNowRefusals,
} from "@provena/domain";

/**
 * PRO-649. The pause reasons, the overridable two, what a Role waits for, what a visit
 * did, the refusals of Run next cycle now and the policy thresholds are written in the
 * domain package and in the CHECKs, defaults and doors of the advance migration.
 * Nothing generates one from the other, so this test reads the newest migration that
 * defines each and fails when it differs from the domain value. A new reason, state or
 * threshold extends both together.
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

/**
 * The replacement texts of every in-place patch of one function, in migration order: the migrations
 * newer than the one that created it which name it in a `$patch$` block.
 */
async function patchesOf(signature: string): Promise<readonly string[]> {
  const names = (await readdir(migrationsUrl))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  const patches: string[] = [];
  for (const name of names) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    if (sql.includes(`create function ${signature.split("(")[0]}(`)) continue;
    for (const patch of sql.matchAll(
      new RegExp(
        `'${signature.replaceAll("(", "\\(").replaceAll(")", "\\)")}',\\s*\\$old\\$[\\s\\S]*?\\$old\\$,\\s*\\$new\\$([\\s\\S]*?)\\$new\\$`,
        "gu",
      ),
    )) {
      patches.push(patch[1]!);
    }
  }
  return patches;
}

/** The quoted words of the parenthesised list that follows `anchor`. */
function literalsAfter(sql: string, anchor: string): readonly string[] {
  const start = sql.indexOf(anchor);
  assert.notEqual(start, -1, `${anchor} is present`);
  const open = sql.indexOf("(", start + anchor.length - 1);
  const close = sql.indexOf(")", open);
  return Array.from(
    sql.slice(open, close).matchAll(/'([a-z_]+)'/gu),
    (match) => match[1]!,
  );
}

/** The body of one function the migration creates, up to its closing `$function$`. */
function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`create function private.${name}(`);
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

const sorted = (values: Iterable<string>) => [...values].sort();

test("the settings pause check allows exactly the domain's eight reasons", async () => {
  const sql = await newestMigrationContaining(
    "autonomous_sourcing_settings_pause_reason_check",
    "'queue_full', 'targets_exhausted'",
  );
  const anchor = "pause_reason is null or pause_reason in (";
  assert.deepEqual(
    sorted(literalsAfter(sql, anchor)),
    sorted(autonomousSourcingPauseReasons),
  );
});

test("a Resume covers exactly the overridable two, in the check and in the door", async () => {
  const sql = await newestMigrationContaining(
    "autonomous_sourcing_settings_override_reason_check",
  );
  assert.deepEqual(literalsAfter(sql, "or pause_override_reason in ("), [
    ...autonomousSourcingOverridablePauseReasons,
  ]);
  const door = functionBody(sql, "resume_autonomous_sourcing");
  assert.deepEqual(
    literalsAfter(door, "settings_record.pause_reason not in ("),
    [...autonomousSourcingOverridablePauseReasons],
  );
});

test("a cycle's trigger is one of the domain's four", async () => {
  const sql = await newestMigrationContaining(
    "constraint autonomous_sourcing_cycles_trigger_check check (",
  );
  assert.deepEqual(literalsAfter(sql, "trigger in ("), [
    ...autonomousSourcingCycleTriggers,
  ]);
});

test("the state read names exactly the domain's seven waits, beside paused and starting", async () => {
  const sql = await newestMigrationContaining(
    "create function private.autonomous_sourcing_advance_state(",
  );
  const body = functionBody(sql, "autonomous_sourcing_advance_state");
  // Later migrations patch the body in place and add a wait, so the states they write count too.
  const states = [
    ...Array.from(
      [
        body,
        ...(await patchesOf("private.autonomous_sourcing_advance_state(uuid)")),
      ]
        .join("\n")
        .matchAll(/found_state := '([a-z_]+)'/gu),
      (match) => match[1]!,
    ),
  ];
  assert.deepEqual(
    sorted(new Set(states)),
    sorted([...autonomousSourcingAdvanceWaitStates, "paused", "starting"]),
  );
  const conditions = Array.from(
    body.matchAll(/then '([a-z_]+)'\n?/gu),
    (match) => match[1]!,
  ).filter((reason) =>
    (autonomousSourcingPauseReasons as readonly string[]).includes(reason),
  );
  // The per-company read never produces the two reasons of the role_personas mode.
  const personaOnlyReasons = ["member_paused", "weekly_target_met"];
  assert.deepEqual(
    sorted(new Set([...conditions, "low_approval"])),
    sorted(
      autonomousSourcingPauseReasons.filter(
        (reason) => !personaOnlyReasons.includes(reason),
      ),
    ),
    "the state read can produce every pause reason and no other",
  );
  const triggers = Array.from(
    body.matchAll(/found_trigger := '([a-z_]+)'/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(sorted(new Set(triggers)), ["switch_on", "threshold"]);
});

test("a visit answers exactly the domain's six outcomes", async () => {
  // The migration that gave the door a second name left a wrapper under this one, so the body that
  // holds the outcomes is the newest definition that has them.
  const sql = await newestMigrationContaining(
    "create function private.advance_autonomous_sourcing_role(",
    "refused_reason := case opened_record.outcome",
  );
  const body = functionBody(sql, "advance_autonomous_sourcing_role");
  const outcomes = Array.from(
    body.matchAll(/return query select '([a-z_]+)'::text/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(
    sorted(new Set(outcomes)),
    sorted(autonomousSourcingAdvanceOutcomes),
  );
});

test("Run next cycle now refuses with exactly the domain's two extra reasons", async () => {
  // The migration that gave the door a third name left a wrapper under this one, so the body that
  // holds the refusals is the newest definition that has them.
  const sql = await newestMigrationContaining(
    "create function private.request_autonomous_sourcing_cycle_v2(",
    "refusal := 'too_few_decisions'",
  );
  const body = functionBody(sql, "request_autonomous_sourcing_cycle_v2");
  const refusals = Array.from(
    body.matchAll(/refusal := '([a-z_]+)'/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(
    sorted(new Set(refusals)),
    sorted(autonomousSourcingRunNowRefusals),
  );
});

test("the policy thresholds default to the domain's values, inside the domain's ranges", async () => {
  const sql = await newestMigrationContaining(
    "add column pause_queue_undecided_max smallint",
  );
  const defaults = autonomousSourcingAdvanceDefaults;
  const ranges = autonomousSourcingAdvanceRanges;
  assert.ok(
    sql.includes(
      `add column pause_queue_undecided_max smallint not null default ${defaults.pauseQueueUndecidedMax}`,
    ),
  );
  assert.ok(
    sql.includes(
      `add column pause_low_approval_max_percent smallint not null default ${defaults.pauseLowApprovalMaxPercent}`,
    ),
  );
  assert.ok(
    sql.includes(
      `add column pause_low_approval_min_decisions smallint not null default ${defaults.pauseLowApprovalMinDecisions}`,
    ),
  );
  assert.ok(
    sql.includes(
      `pause_queue_undecided_max between ${ranges.pauseQueueUndecidedMax[0]} and ${ranges.pauseQueueUndecidedMax[1]}\n    and pause_low_approval_max_percent between ${ranges.pauseLowApprovalMaxPercent[0]} and ${ranges.pauseLowApprovalMaxPercent[1]}\n    and pause_low_approval_min_decisions between ${ranges.pauseLowApprovalMinDecisions[0]} and ${ranges.pauseLowApprovalMinDecisions[1]}`,
    ),
    "the check keeps each column inside its range",
  );
  assert.ok(
    sql.includes(
      `'${defaults.pauseQueueUndecidedMax}:${defaults.pauseLowApprovalMaxPercent}:${defaults.pauseLowApprovalMinDecisions}'`,
    ),
    "the migration checks that version 1 reads the defaults",
  );
});

test("the share of a cycle that must be decided and the batch of decisions are the learning trigger's", () => {
  assert.equal(
    autonomousSourcingAdvanceDefaults.cycleDecidedPercent,
    autonomousSourcingLearningTriggerDefaults.cycleDecidedPercent,
  );
  assert.equal(
    autonomousSourcingAdvanceDefaults.decisionBatchMin,
    autonomousSourcingLearningTriggerDefaults.decisionBatchMin,
  );
});

test("the decided share and the low approval rule are in integers, as the domain's", async () => {
  const sql = await newestMigrationContaining(
    "create function private.autonomous_sourcing_cycle_is_decided_enough(",
  );
  assert.ok(
    sql.includes(
      "select p_decided::bigint * 100 >= p_percent::bigint * (p_waiting::bigint + p_decided::bigint);",
    ),
    "decided times 100 at least the percent of waiting plus decided",
  );
  assert.ok(
    sql.includes(
      "select p_queued = 0\n    or (p_decided >= p_min and p_approved::bigint * 100 < p_percent::bigint * p_decided);",
    ),
    "a cycle that queued nobody, or at least the minimum of decisions and approved times 100 under the percent of decided",
  );
});

test("the queue pauses above the limit, not at it", async () => {
  const sql = await newestMigrationContaining(
    "create function private.autonomous_sourcing_advance_state(",
  );
  assert.ok(
    sql.includes(
      "when undecided_value > policy_record.pause_queue_undecided_max",
    ),
  );
});
