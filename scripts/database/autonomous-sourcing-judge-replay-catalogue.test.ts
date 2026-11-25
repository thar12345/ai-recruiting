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
  assert.deepEqual([...autonomousJudgeReplayKinds], ["prompt"]);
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
