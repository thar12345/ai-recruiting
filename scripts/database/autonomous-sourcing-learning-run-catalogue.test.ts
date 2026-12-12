import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { autonomousSourcingPersonaLearningAgentJsonSchema } from "@provena/contracts";
import {
  autonomousSourcingLearningAttemptsMaximum,
  autonomousSourcingLearningCountKeys,
  autonomousSourcingLearningDispatchLostAfterHours,
  autonomousSourcingLearningDismissedLinesMaximum,
  autonomousSourcingLearningExampleKinds,
  autonomousSourcingLearningFailureBackoffHours,
  autonomousSourcingLearningMinimumCitations,
  autonomousSourcingLearningNameTokenMinimumLength,
  autonomousSourcingLearningPromptVersions,
  autonomousSourcingLearningRunErrorCodes,
  autonomousSourcingLearningRunStatuses,
  autonomousSourcingLearningRunTriggerKinds,
  autonomousSourcingLearningTriggerDefaults,
  autonomousSourcingLearningTriggerRanges,
  autonomousSourcingReviewDecisions,
  autonomousSourcingVerdicts,
} from "@provena/domain";

/**
 * PRO-647. The learning run vocabulary, the attempt, citation and backoff limits and
 * the policy defaults are written in the domain package and in the CHECKs, defaults
 * and doors of the learning runs migration. Nothing generates one from the other, so
 * this test reads the newest migration that defines each and fails when it differs
 * from the domain value. A new status, trigger or code, or a new limit, extends both
 * together.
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

const runsTable = "create table app.autonomous_sourcing_learning_runs";
const decisionsTable =
  "create table app.autonomous_sourcing_learning_run_decisions";

test("a run has exactly the domain's statuses and trigger kinds, in order", async () => {
  const sql = await newestMigrationContaining(runsTable);
  assert.deepEqual(
    literalsAfter(
      sql,
      "autonomous_sourcing_learning_runs_status_check check (\n    status in (",
    ),
    [...autonomousSourcingLearningRunStatuses],
  );
  assert.deepEqual(
    literalsAfter(
      sql,
      "autonomous_sourcing_learning_runs_trigger_check check (\n    trigger_kind in (",
    ),
    [...autonomousSourcingLearningRunTriggerKinds],
  );
});

test("a run has exactly the domain's error codes, in order", async () => {
  const sql = await newestMigrationContaining(runsTable);
  assert.deepEqual(
    literalsAfter(
      sql,
      "autonomous_sourcing_learning_runs_error_check check (\n    error_code is null or error_code in (",
    ),
    [...autonomousSourcingLearningRunErrorCodes],
  );
});

test("the generated one-active-run rule names the domain's active statuses", async () => {
  const sql = await newestMigrationContaining(runsTable);
  assert.ok(
    sql.includes("case when status in ('queued', 'drafting') then role_id end"),
    "the generated column holds the Role while a run is queued or drafting",
  );
  assert.deepEqual([...autonomousSourcingLearningRunStatuses].slice(0, 2), [
    "queued",
    "drafting",
  ]);
});

test("a run decision has exactly the domain's decisions, verdicts and example kinds", async () => {
  const sql = await newestMigrationContaining(decisionsTable);
  assert.deepEqual(
    literalsAfter(
      sql,
      "autonomous_sourcing_learning_run_decisions_decision_check check (\n    decision in (",
    ),
    [...autonomousSourcingReviewDecisions],
  );
  assert.deepEqual(
    literalsAfter(
      sql,
      "autonomous_sourcing_learning_run_decisions_verdict_check check (\n    judge_verdict is null or judge_verdict in (",
    ),
    [...autonomousSourcingVerdicts],
  );
  assert.deepEqual(
    literalsAfter(
      sql,
      "autonomous_sourcing_learning_run_decisions_kind_check check (\n    kind in (",
    ),
    [...autonomousSourcingLearningExampleKinds],
  );
});

test("the door that derives an example kind follows the domain's rule", async () => {
  const sql = await newestMigrationContaining(
    "create function private.autonomous_sourcing_learning_example_kind",
  );
  assert.ok(
    sql.includes(
      "when 'approved' then case when p_judge_verdict = 'no' then 'overrule' else 'approval' end",
    ),
    "an approval of a judge no is an overrule",
  );
  assert.ok(
    sql.includes(
      "when 'rejected' then case when p_judge_verdict = 'strong' then 'overrule' else 'reject' end",
    ),
    "a rejection of a judge strong is an overrule",
  );
});

test("a run makes at most the domain's attempts, in the table and in the doors", async () => {
  const sql = await newestMigrationContaining(runsTable);
  const attempts = autonomousSourcingLearningAttemptsMaximum;
  assert.ok(
    sql.includes(
      `autonomous_sourcing_learning_runs_attempts_check check (\n    attempt_count between 0 and ${attempts})`,
    ),
    "the table refuses a third attempt",
  );
  assert.ok(
    sql.includes(`if run_record.attempt_count >= ${attempts} then`),
    "the begin door refuses a third attempt",
  );
  assert.ok(
    sql.includes(
      `p_outcome = 'output_invalid' and run_record.attempt_count < ${attempts}`,
    ),
    "only an invalid answer before the last attempt is asked for again",
  );
});

test("a line must cite at least the domain's number of decisions", async () => {
  const sql = await newestMigrationContaining(runsTable);
  assert.ok(
    sql.includes(
      `or known_total < ${autonomousSourcingLearningMinimumCitations}`,
    ),
    "the completion door refuses a line that cites fewer",
  );
});

test("a failed run keeps the Role waiting the domain's hours, and a lost run is the domain's", async () => {
  const sql = await newestMigrationContaining(runsTable);
  assert.ok(
    sql.includes(
      `run_row.completed_at > queued_time - interval '${autonomousSourcingLearningFailureBackoffHours} hours'`,
    ),
    "a failure in the last hours blocks a new run",
  );
  assert.ok(
    sql.includes(
      `run_row.created_at <= queued_time - interval '${autonomousSourcingLearningDispatchLostAfterHours} hour'`,
    ),
    "a run queued that long ago is dispatch_lost",
  );
});

test("the agent is told at most the domain's number of dismissed lines", async () => {
  const sql = await newestMigrationContaining(runsTable);
  assert.ok(
    sql.includes(
      `order by newest.created_at desc, newest.line_id\n    limit ${autonomousSourcingLearningDismissedLinesMaximum}`,
    ),
    "the begin door returns that many deleted lines",
  );
});

test("the policy columns default to the domain's values, inside the domain's ranges", async () => {
  const sql = await newestMigrationContaining(
    "add column decision_batch_min smallint",
  );
  const defaults = autonomousSourcingLearningTriggerDefaults;
  const ranges = autonomousSourcingLearningTriggerRanges;
  assert.ok(
    sql.includes(
      `add column decision_batch_min smallint not null default ${defaults.decisionBatchMin}`,
    ),
  );
  assert.ok(
    sql.includes(
      `add column cycle_decided_percent smallint not null default ${defaults.cycleDecidedPercent}`,
    ),
  );
  assert.ok(
    sql.includes(
      `add column learning_decisions_max smallint not null default ${defaults.decisionsMax}`,
    ),
  );
  assert.ok(
    sql.includes(
      `decision_batch_min between ${ranges.decisionBatchMin[0]} and ${ranges.decisionBatchMin[1]}\n    and cycle_decided_percent between ${ranges.cycleDecidedPercent[0]} and ${ranges.cycleDecidedPercent[1]}\n    and learning_decisions_max between ${ranges.decisionsMax[0]} and ${ranges.decisionsMax[1]}`,
    ),
    "the check keeps each column inside its range",
  );
  assert.ok(
    sql.includes(
      `'${defaults.decisionBatchMin}:${defaults.cycleDecidedPercent}:${defaults.decisionsMax}'`,
    ),
    "the migration checks that version 1 reads the defaults",
  );
});

test("the doors accept only closed lists of codes, each from the domain", async () => {
  const sql = await newestMigrationContaining(runsTable);
  const known = new Set<string>(autonomousSourcingLearningRunErrorCodes);
  const doorCodes = (anchor: string): readonly string[] =>
    literalsAfter(sql, anchor);

  const failDoor = doorCodes(
    "p_claim_token is null or p_error_code is null\n    or p_error_code not in (",
  );
  assert.deepEqual(failDoor, [
    "not_enabled",
    "role_inactive",
    "role_brain_not_approved",
    "prompt_unavailable",
    "monthly_cap_reached",
    "no_decisions",
    "attempt_interrupted",
  ]);
  const provider = doorCodes(
    "(p_outcome = 'provider_failed' and (p_error_code is null or p_error_code not in (",
  );
  const unavailable = doorCodes(
    "(p_outcome = 'agent_unavailable' and (p_error_code is null or p_error_code not in (",
  );
  for (const code of [...failDoor, ...provider, ...unavailable]) {
    assert.ok(known.has(code), `${code} is a domain error code`);
  }
  // Every code is written somewhere a run can end with it.
  const onlyByDoors = new Set<string>([
    "completion_refused",
    "dispatch_lost",
    "output_invalid",
    "workflow_retries_exhausted",
  ]);
  for (const code of autonomousSourcingLearningRunErrorCodes) {
    assert.ok(
      [...failDoor, ...provider, ...unavailable].includes(code) ||
        onlyByDoors.has(code),
      `${code} can end a run`,
    );
    assert.ok(sql.includes(`'${code}'`), `${code} appears in the migration`);
  }
});

const personaCompletion =
  "create function private.complete_autonomous_sourcing_learning_run_v2(";

/** The text of the function whose definition starts at `anchor`, up to its closing dollar quote. */
function bodyOf(sql: string, anchor: string): string {
  const start = sql.indexOf(anchor);
  assert.notEqual(start, -1, `${anchor} is present`);
  return sql.slice(
    start,
    sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1),
  );
}

test("the persona-aware completion takes exactly the domain's counts, in code-point order", async () => {
  const sql = await newestMigrationContaining(personaCompletion);
  const body = bodyOf(
    sql,
    "create function private.autonomous_sourcing_learning_counts_v2_are_valid(",
  );
  const listed = Array.from(
    body
      .slice(body.indexOf("array["), body.indexOf("]::text[]"))
      .matchAll(/'([A-Za-z]+)'/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(listed, [...autonomousSourcingLearningCountKeys]);
  // The run keeps one column for each count the door stores.
  for (const key of autonomousSourcingLearningCountKeys) {
    const column = key.replace(
      /[A-Z]/gu,
      (letter) => `_${letter.toLowerCase()}`,
    );
    assert.ok(
      sql.includes(`${column} = (p_counts_json ->> '${key}')::integer`),
      `${key} is stored in ${column}`,
    );
  }
});

test("the persona-aware completion holds the domain's citation minimum and name length", async () => {
  const sql = await newestMigrationContaining(personaCompletion);
  const completion = bodyOf(sql, personaCompletion);
  assert.ok(
    completion.includes(
      `or known_total < ${autonomousSourcingLearningMinimumCitations}`,
    ),
    "a line that cites fewer is refused here too",
  );
  const tokens = bodyOf(
    sql,
    "create function private.autonomous_sourcing_name_tokens(",
  );
  assert.ok(
    tokens.includes(
      `pg_catalog.char_length(token_row.token) >= ${autonomousSourcingLearningNameTokenMinimumLength}`,
    ),
    "a name shorter than the domain's floor is no token",
  );
});

test("the begin and completion doors read exactly the domain's prompt versions", async () => {
  const sql = await newestMigrationContaining(personaCompletion);
  const list = `array[${autonomousSourcingLearningPromptVersions.join(", ")}]`;
  const begin = bodyOf(
    sql,
    "create function private.begin_autonomous_sourcing_learning_attempt_v4(",
  );
  assert.equal(begin.split(`version_number = any (${list})`).length - 1, 2);
  const completion = bodyOf(sql, personaCompletion);
  assert.ok(completion.includes(`pinned_version = any (${list})`));
  assert.ok(completion.includes("pinned_version = 1 and exists"));
});

test("the second learning prompt's stored schema is the contracts schema", async () => {
  const sql = await newestMigrationContaining(personaCompletion);
  const block = sql
    .split("do $autonomous_sourcing_learning_prompt_v2$")[1]
    ?.split("$autonomous_sourcing_learning_prompt_v2$;")[0];
  assert.ok(block);
  const schema = block.match(/\$schema\$([\s\S]*?)\$schema\$/u)?.[1];
  assert.ok(schema);
  assert.deepEqual(
    JSON.parse(schema),
    JSON.parse(
      JSON.stringify(autonomousSourcingPersonaLearningAgentJsonSchema),
    ),
  );
});

test("the examples are chosen in SQL over the kinds the domain derives, and the answer holds none", async () => {
  const sql = await newestMigrationContaining(personaCompletion);
  const picks = bodyOf(
    sql,
    "create function private.autonomous_sourcing_learning_example_picks(",
  );
  for (const kind of autonomousSourcingLearningExampleKinds) {
    assert.ok(picks.includes(`'${kind}'`), `${kind} is a kind the picks name`);
  }
  assert.ok(
    !bodyOf(
      sql,
      "create function private.autonomous_sourcing_learning_answer_v2_is_valid(",
    ).includes("examples"),
    "the second answer has no examples key",
  );
});
