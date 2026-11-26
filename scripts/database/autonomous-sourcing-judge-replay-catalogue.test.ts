import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { autonomousJudgeProfileProjectionVersion } from "@provena/contracts";
import {
  autonomousJudgeReplayBatchStatuses,
  autonomousJudgeReplayCapability,
  autonomousJudgeReplayCostCapCeilingMicroUsd,
  autonomousJudgeReplayDispatchLostAfterHours,
  autonomousJudgeReplayRunLostAfterHours,
  autonomousJudgeReplayErrorCodes,
  autonomousJudgeReplayHumanDecisions,
  autonomousJudgeReplayIdempotencyKeyPrefix,
  autonomousJudgeReplayKinds,
  autonomousJudgeReplayMaxDecisions,
  autonomousJudgeReplayReserveMicroUsd,
  autonomousJudgeReplayResultStatuses,
  autonomousJudgeReplaySkipReasons,
  autonomousJudgeReplayStatuses,
  autonomousJudgeReplayStopReasons,
  autonomousLearningReplayAttemptsMaximum,
  autonomousLearningReplayCapability,
  autonomousLearningReplayIdempotencyKeyPrefix,
  autonomousLearningReplayJudgeAttemptsMaximum,
  autonomousLearningReplayRequestOutcomes,
  autonomousLearningReplayReserveMicroUsd,
  autonomousLearningReplayStatuses,
  autonomousLearningReplayStopReasons,
  autonomousSourcingLearningExampleKinds,
  estimateAutonomousLearningReplayModelCalls,
  isAutonomousSourcingCycleDecided,
  autonomousSourcingVerdicts,
} from "@provena/domain";

/**
 * PRO-662. The replay vocabulary, the ceilings, the capability and the reserve are written in
 * the domain package and in the CHECKs and doors of the judge replay migration. Nothing
 * generates one from the other, so this test reads the migration and fails when a literal
 * differs from the domain value. The projection version the doors skip on is tied to the
 * application's constant the same way.
 */

const migration = readFileSync(
  new URL(
    "../../supabase/migrations/20261125070945_autonomous_sourcing_judge_replay.sql",
    import.meta.url,
  ),
  "utf8",
);

/** The quoted words of the parenthesised list that follows `anchor`. */
function literalsAfter(anchor: string): readonly string[] {
  const start = migration.indexOf(anchor);
  assert.notEqual(start, -1, `${anchor} is present`);
  const open = migration.indexOf("(", start + anchor.length - 1);
  const close = migration.indexOf(")", open);
  return Array.from(
    migration.slice(open, close).matchAll(/'([a-z_]+)'/gu),
    (match) => match[1]!,
  );
}

test("a replay has exactly the domain's kind, statuses, stop reasons and error codes", () => {
  // PRO-663 widened the kinds; the judge replay migration wrote the first of them, and the learning
  // replay catalogue below holds the widened check.
  assert.deepEqual([...autonomousJudgeReplayKinds], ["prompt", "learning"]);
  assert.ok(
    migration.includes(
      `autonomous_sourcing_judge_replays_kind_check check (\n    kind = '${autonomousJudgeReplayKinds[0]}' and learnings_version_id is null)`,
    ),
    "a prompt replay sends each judgement's own learnings",
  );
  assert.deepEqual(
    literalsAfter(
      "autonomous_sourcing_judge_replays_status_check check (\n    status in (",
    ),
    [...autonomousJudgeReplayStatuses],
  );
  assert.deepEqual(
    literalsAfter(
      "autonomous_sourcing_judge_replays_stop_reason_check check (\n    stop_reason is null or (status = 'completed' and stop_reason in (",
    ),
    [...autonomousJudgeReplayStopReasons],
  );
  assert.deepEqual(literalsAfter("(error_code is null or error_code in ("), [
    ...autonomousJudgeReplayErrorCodes,
  ]);
});

test("the one-active-replay rule names the domain's two active statuses", () => {
  assert.ok(
    migration.includes(
      "case when status in ('queued', 'judging') then 'global' end",
    ),
  );
  assert.deepEqual([...autonomousJudgeReplayStatuses].slice(0, 2), [
    "queued",
    "judging",
  ]);
});

test("a batch and a result have exactly the domain's statuses and reasons", () => {
  assert.deepEqual(
    literalsAfter(
      "autonomous_sourcing_judge_replay_batches_status_check check (\n    status in (",
    ),
    [...autonomousJudgeReplayBatchStatuses],
  );
  assert.deepEqual(
    literalsAfter(
      "autonomous_sourcing_judge_replay_results_status_check check (\n    status in (",
    ),
    [...autonomousJudgeReplayResultStatuses],
  );
  assert.deepEqual(literalsAfter("(skip_reason is null or skip_reason in ("), [
    ...autonomousJudgeReplaySkipReasons,
  ]);
  assert.deepEqual(
    literalsAfter(
      "autonomous_sourcing_judge_replay_results_human_check check (\n    human_decision in (",
    ),
    [...autonomousJudgeReplayHumanDecisions],
  );
  assert.deepEqual(
    literalsAfter(
      "autonomous_sourcing_judge_replay_results_original_check check (\n    original_verdict in (",
    ),
    [...autonomousSourcingVerdicts],
  );
});

test("the request's ceilings and the reserve are the domain's", () => {
  assert.ok(
    migration.includes(
      `max_decisions between 1 and ${String(autonomousJudgeReplayMaxDecisions)}`,
    ),
    "the table holds the most decisions",
  );
  assert.ok(
    migration.includes(
      `cost_cap_micro_usd between ${String(autonomousJudgeReplayReserveMicroUsd)} and ${String(autonomousJudgeReplayCostCapCeilingMicroUsd)}`,
    ),
    "the table holds the cost cap between one reserve and the ceiling",
  );
  assert.ok(
    migration.includes(
      `p_max_decisions not between 1 and ${String(autonomousJudgeReplayMaxDecisions)}`,
    ),
    "the door refuses more decisions",
  );
  assert.ok(
    migration.includes(
      `p_cost_cap_micro_usd > ${String(autonomousJudgeReplayCostCapCeilingMicroUsd)}`,
    ),
    "the door refuses a cap over the ceiling",
  );
  assert.equal(autonomousJudgeReplayCostCapCeilingMicroUsd, 50_000_000);
  assert.equal(autonomousJudgeReplayReserveMicroUsd, 200_000);
  assert.ok(
    migration.includes("select 200000::bigint;") === false,
    "the replay defines no reserve of its own: it uses the judge's",
  );
  assert.ok(
    migration.includes(
      "reserve constant bigint := private.autonomous_sourcing_judgement_reserve_micro_usd();",
    ),
    "the doors use the judge's reserve",
  );
});

const squeezed = migration.replace(/\s+/gu, " ");

function sweepInterval(condition: RegExp): readonly string[] {
  return [...squeezed.matchAll(condition)].map((found) => found[1]!);
}

test("a queued replay is ended as dispatch lost after the domain's hours", () => {
  assert.equal(autonomousJudgeReplayDispatchLostAfterHours, 1);
  // The condition of the queued sweep itself, so another interval in the file cannot satisfy it.
  assert.deepEqual(
    sweepInterval(
      /where replay_row\.status = 'queued' and replay_row\.created_at <= as_of - interval '(\d+ hours?)' order by/gu,
    ),
    [`${String(autonomousJudgeReplayDispatchLostAfterHours)} hour`],
  );
  assert.ok(
    squeezed.includes("lost.id, 'failed', null, 'dispatch_lost', 'failed'"),
  );
});

test("a judging replay nothing has touched is ended as run lost after the domain's hours", () => {
  assert.equal(autonomousJudgeReplayRunLostAfterHours, 1);
  // The condition of the judging sweep itself: the lease end or the last heartbeat of its job run.
  assert.deepEqual(
    sweepInterval(
      /where job_row\.id = lost\.job_run_id and coalesce\(job_row\.lease_expires_at, job_row\.heartbeat_at\) <= as_of - interval '(\d+ hours?)' for update/gu,
    ),
    [`${String(autonomousJudgeReplayRunLostAfterHours)} hour`],
  );
  assert.ok(squeezed.includes("lost.id, 'failed', null, 'run_lost', 'failed'"));
});

test("every attempt's AI run has the replay capability and a key of its own prefix", () => {
  assert.equal(
    autonomousJudgeReplayCapability,
    "autonomous_sourcing_judgement_replay",
  );
  assert.notEqual(
    autonomousJudgeReplayCapability,
    "autonomous_sourcing_judgement",
  );
  assert.ok(
    migration.includes(`new_run_id, '${autonomousJudgeReplayCapability}'`),
    "the begin door writes the capability",
  );
  assert.ok(
    migration.includes(
      `run_row.capability = '${autonomousJudgeReplayCapability}'`,
    ),
    "the spend and the settle read the capability",
  );
  assert.ok(
    migration.includes(
      `'${autonomousJudgeReplayIdempotencyKeyPrefix}' || replay_record.id::text`,
    ),
    "the begin door writes the key prefix",
  );
  assert.ok(
    migration.includes(
      `run_row.idempotency_key = '${autonomousJudgeReplayIdempotencyKeyPrefix}'`,
    ),
    "the spend finds the attempts by the same prefix",
  );
  assert.ok(
    !autonomousJudgeReplayIdempotencyKeyPrefix.startsWith(
      "autonomous-sourcing-judgement:",
    ),
  );
});

test("the replay only skips a judgement made under the projection the application sends", () => {
  assert.equal(autonomousJudgeProfileProjectionVersion, 1);
  assert.match(
    migration,
    /create function private\.autonomous_sourcing_judge_projection_version\(\)\nreturns integer\nlanguage sql\nimmutable\nset search_path = ''\nas \$function\$\n {2}select 1;/u,
  );
});

// ---------------------------------------------------------------------------
// PRO-663. The learning replay's literals
// ---------------------------------------------------------------------------

const learningMigration = readFileSync(
  new URL(
    "../../supabase/migrations/20261125120319_autonomous_sourcing_learning_replay.sql",
    import.meta.url,
  ),
  "utf8",
);
const learningRunsMigration = readFileSync(
  new URL(
    "../../supabase/migrations/20261121232130_autonomous_sourcing_learning_runs.sql",
    import.meta.url,
  ),
  "utf8",
);
const learningSqueezed = learningMigration.replace(/\s+/gu, " ");

/** The quoted words of the parenthesised list that follows `anchor` in the learning replay migration. */
function learningLiteralsAfter(anchor: string): readonly string[] {
  const start = learningMigration.indexOf(anchor);
  assert.notEqual(start, -1, `${anchor} is present`);
  const open = learningMigration.indexOf("(", start + anchor.length - 1);
  const close = learningMigration.indexOf(")", open);
  return Array.from(
    learningMigration.slice(open, close).matchAll(/'([a-z_]+)'/gu),
    (match) => match[1]!,
  );
}

test("a learning replay has exactly the domain's kinds, learning statuses and stop reasons", () => {
  assert.deepEqual(
    learningLiteralsAfter(
      "autonomous_sourcing_judge_replays_kind_check check (\n    kind in (",
    ),
    [...autonomousJudgeReplayKinds],
  );
  assert.deepEqual(
    learningLiteralsAfter("learning_status is null or learning_status in ("),
    [...autonomousLearningReplayStatuses],
  );
  assert.deepEqual(
    learningLiteralsAfter(
      "(learning_stop_reason is null or learning_stop_reason in (",
    ),
    ["cost_cap_reached", ...autonomousLearningReplayStopReasons],
  );
  assert.deepEqual(
    learningLiteralsAfter("or (kind = 'learning' and stop_reason in ("),
    [...autonomousLearningReplayStopReasons],
  );
  assert.deepEqual(
    learningLiteralsAfter(
      "autonomous_sourcing_judge_replays_stop_reason_check check (\n    stop_reason is null or (status = 'completed' and (\n      stop_reason in (",
    ),
    [...autonomousJudgeReplayStopReasons],
  );
  // The finalize door accepts the judge's four and the learning step's six, and nothing else.
  const finalizeList = [
    ...autonomousJudgeReplayStopReasons,
    ...autonomousLearningReplayStopReasons,
  ];
  assert.ok(
    learningSqueezed.includes(
      `p_stop_reason not in ( ${finalizeList.map((reason) => `'${reason}'`).join(", ")}))`,
    ),
    "the finalize door's list",
  );
});

test("every answer of the learning request door the domain names is a literal of the door", () => {
  for (const outcome of autonomousLearningReplayRequestOutcomes) {
    assert.ok(
      learningMigration.includes(`'${outcome}'`),
      `${outcome} is an outcome the door gives`,
    );
  }
  assert.equal(new Set(autonomousLearningReplayRequestOutcomes).size, 19);
});

test("the learning step's capability, key prefix and attempts are the domain's", () => {
  assert.equal(
    autonomousLearningReplayCapability,
    "autonomous_sourcing_learning_replay",
  );
  assert.ok(
    !autonomousLearningReplayCapability.startsWith(
      "autonomous_sourcing_learning'",
    ),
  );
  assert.ok(
    learningMigration.includes(
      `new_run_id, '${autonomousLearningReplayCapability}'`,
    ),
    "the begin door writes the capability",
  );
  assert.ok(
    learningMigration.includes(
      `run_row.capability = '${autonomousLearningReplayCapability}'`,
    ),
    "the spend finds the attempts by the capability",
  );
  assert.ok(
    learningMigration.includes(
      `'${autonomousLearningReplayIdempotencyKeyPrefix}' || replay_record.id::text`,
    ),
    "the begin door writes the key prefix",
  );
  assert.ok(
    learningMigration.includes(
      `run_row.idempotency_key = '${autonomousLearningReplayIdempotencyKeyPrefix}'`,
    ),
    "the spend finds them by the same prefix",
  );
  assert.ok(
    !autonomousLearningReplayIdempotencyKeyPrefix.startsWith(
      "autonomous-sourcing-learning:",
    ),
    "and it is not a real learning run's prefix",
  );
  assert.equal(autonomousLearningReplayAttemptsMaximum, 2);
  assert.equal(autonomousLearningReplayJudgeAttemptsMaximum, 2);
  assert.ok(
    learningMigration.includes("learning_attempt_count between 0 and 2"),
    "the table holds two learning attempts",
  );
  assert.ok(
    learningMigration.includes("replay_record.learning_attempt_count >= 2"),
    "and the begin door admits no third",
  );
  assert.ok(
    learningMigration.includes("replay_record.learning_attempt_count < 2"),
    "and the record door asks for one more only after the first",
  );
});

test("the reserves and the estimate of the learning request door are the domain's", () => {
  assert.equal(autonomousLearningReplayReserveMicroUsd, 250_000);
  assert.ok(
    learningRunsMigration.includes(
      `select ${String(autonomousLearningReplayReserveMicroUsd)}::bigint;`,
    ),
    "the learning agent's reserve is the domain's",
  );
  assert.ok(
    learningMigration.includes(
      "learning_reserve constant bigint := private.autonomous_sourcing_learning_reserve_micro_usd();",
    ),
    "the request and begin doors use the learning agent's reserve",
  );
  assert.ok(
    learningMigration.includes(
      "judge_reserve constant bigint := private.autonomous_sourcing_judgement_reserve_micro_usd();",
    ),
    "and the judge's",
  );
  assert.ok(
    learningMigration.includes("n_calls := 1 + n_batches;") &&
      learningMigration.includes("n_max_calls := 2 + 2 * n_batches;") &&
      learningMigration.includes(
        "n_cost := 2 * learning_reserve + 2 * n_batches::bigint * judge_reserve;",
      ),
    "the door's estimate is one learning call and one a batch expected, two of each at most",
  );
  assert.ok(
    learningMigration.includes(
      "p_cost_cap_micro_usd < learning_reserve + judge_reserve",
    ) &&
      learningMigration.includes(
        "replay_record.cost_micro_usd + learning_reserve + judge_reserve",
      ),
    "a cap needs room for the learning call and one batch, at the request and at each learning begin",
  );
  assert.deepEqual(estimateAutonomousLearningReplayModelCalls(3), {
    expected: 4,
    maximum: 8,
    maximumCostMicroUsd: 2 * 250_000 + 6 * 200_000,
  });
  assert.equal(autonomousJudgeReplayReserveMicroUsd, 200_000);
});

test("the decided-cycle rule and the example kinds of the learning replay are the domain's", () => {
  assert.ok(
    learningSqueezed.includes(
      "share_row.decided_count * 100 >= policy_row.cycle_decided_percent * share_row.shown_count",
    ),
    "a cycle is decided when its Members decided at least the policy's share of the results it showed",
  );
  assert.equal(isAutonomousSourcingCycleDecided(10, 8, 80), true);
  assert.equal(isAutonomousSourcingCycleDecided(10, 7, 80), false);
  assert.deepEqual(
    learningLiteralsAfter(
      "autonomous_sourcing_replay_training_decisions_kind_check check (\n    kind in (",
    ),
    [...autonomousSourcingLearningExampleKinds],
  );
  assert.ok(
    learningSqueezed.includes("decision_row.decided_at < cut_at"),
    "the training set is the decisions made before the cut-off",
  );
  assert.ok(
    learningSqueezed.includes("eligible_row.decided_at > cut_at"),
    "and the scored set the decisions made after it",
  );
});
