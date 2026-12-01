import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  autonomousFitJudgeReplayBeginOutcomes,
  autonomousFitJudgeReplayCallsPerProfileMaximum,
  autonomousFitJudgeReplayCapability,
  autonomousFitJudgeReplayClaimOutcomes,
  autonomousFitJudgeReplayFinalizeOutcomes,
  autonomousFitJudgeReplayIdempotencyKeyPrefix,
  autonomousFitJudgeReplayInvalidReasons,
  autonomousFitJudgeReplayJobType,
  autonomousFitJudgeReplayPinOutcomes,
  autonomousFitJudgeReplayReportOutcomes,
  autonomousFitJudgeReplayRequestOutcomes,
  autonomousFitJudgeReplaySettleKinds,
  autonomousFitJudgeReplaySettleOutcomes,
  autonomousJudgeReplayAllKinds,
  autonomousJudgeReplayAllStopReasons,
  autonomousSourcingFitJudgeInvalidReasons,
  autonomousSourcingFitRejectionCodes,
} from "@provena/domain";

/**
 * PRO-794. The fit judge replay's vocabulary is written in the domain package and again in the doors and
 * checks of its migration. Nothing generates one from the other, so this test reads the migration and
 * fails when a door's outcomes, a closed list or a literal differs from its value, when a replaced
 * spend helper loses an arm an earlier ticket gave it, and when the persona helper stops building what
 * the fit judge's begin door builds. The batch judge's own migrations are read, never edited.
 */

const root = new URL("../../supabase/migrations/", import.meta.url);
const fitReplayFile = "20261130105750_autonomous_sourcing_fit_judge_replay.sql";
const migration = readFileSync(new URL(fitReplayFile, root), "utf8");
const fitJudgeMigration = readFileSync(
  new URL("20261130022912_autonomous_sourcing_fit_judge.sql", root),
  "utf8",
);

/** The text of the function `name`, from its create to its closing tag. */
function functionBody(sql: string, name: string): string {
  const start = sql.search(
    new RegExp(`create (?:or replace )?function private\\.${name}\\(`, "u"),
  );
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("as $function$", start));
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

/** Every outcome a function can answer: the literals it assigns or returns first. */
function outcomesOf(name: string): readonly string[] {
  const body = functionBody(migration, name);
  const found = new Set<string>();
  for (const match of body.matchAll(
    /(?:return query select |\boutcome := |\bresult_outcome := |\brefusal := )'([a-z_]+)'/gu,
  )) {
    found.add(match[1]!);
  }
  return [...found];
}

function sorted(values: readonly string[]): readonly string[] {
  return [...values].sort();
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

test("the replay kinds, the stop reasons and the invalid reasons are the domain's", () => {
  assert.deepEqual(
    sorted(literalsAfter(migration, "check (kind in ")),
    sorted(autonomousJudgeReplayAllKinds),
  );
  // The stop reason check holds the batch judge's four, the learning replay's six and the fit replay's one.
  const stopCheck = migration.slice(
    migration.indexOf(
      "add constraint autonomous_sourcing_judge_replays_stop_reason_check",
    ),
    migration.indexOf(
      "alter table app.autonomous_sourcing_judge_replays\n  validate constraint autonomous_sourcing_judge_replays_stop_reason_check",
    ),
  );
  assert.deepEqual(
    sorted(
      [...stopCheck.matchAll(/'([a-z_]+)'/gu)]
        .map((match) => match[1]!)
        .filter((word) =>
          (autonomousJudgeReplayAllStopReasons as readonly string[]).includes(
            word,
          ),
        ),
    ),
    sorted(autonomousJudgeReplayAllStopReasons),
  );
  // The invalid reasons are the batch judge's five and the fit judge's, which share four.
  const invalidCheck = migration.slice(
    migration.indexOf(
      "add constraint autonomous_sourcing_judge_replay_results_invalid_reason_check",
    ),
    migration.indexOf(
      "validate constraint autonomous_sourcing_judge_replay_results_invalid_reason_check",
    ),
  );
  const invalid = [...invalidCheck.matchAll(/'([a-z_]+)'/gu)].map(
    (match) => match[1]!,
  );
  assert.deepEqual(
    sorted(invalid),
    sorted([
      ...new Set([
        ...autonomousSourcingFitJudgeInvalidReasons,
        "missing_from_answer",
      ]),
    ]),
  );
  assert.deepEqual(
    [...autonomousFitJudgeReplayInvalidReasons],
    [...autonomousSourcingFitJudgeInvalidReasons],
  );
});

test("each door answers exactly the outcomes of its domain tuple", () => {
  assert.deepEqual(
    sorted(outcomesOf("request_autonomous_sourcing_fit_judge_replay")),
    sorted(autonomousFitJudgeReplayRequestOutcomes),
  );
  assert.deepEqual(
    sorted(outcomesOf("claim_autonomous_sourcing_fit_judge_replay")),
    sorted(autonomousFitJudgeReplayClaimOutcomes),
  );
  assert.deepEqual(
    sorted(outcomesOf("pin_autonomous_sourcing_fit_judge_replay_brief")),
    sorted(autonomousFitJudgeReplayPinOutcomes),
  );
  assert.deepEqual(
    sorted(outcomesOf("begin_autonomous_sourcing_fit_judge_replay_batch")),
    sorted(autonomousFitJudgeReplayBeginOutcomes),
  );
  assert.deepEqual(
    sorted(outcomesOf("settle_autonomous_sourcing_fit_judge_replay_batch")),
    sorted(autonomousFitJudgeReplaySettleOutcomes),
  );
  assert.deepEqual(
    sorted(outcomesOf("finalize_autonomous_sourcing_fit_judge_replay")),
    sorted(autonomousFitJudgeReplayFinalizeOutcomes),
  );
  assert.deepEqual(
    sorted(outcomesOf("read_autonomous_sourcing_fit_judge_replay_report")),
    sorted(autonomousFitJudgeReplayReportOutcomes),
  );
});

test("the settle door's kinds, the repair rejection codes and the replay's literals are the domain's", () => {
  const settle = functionBody(
    migration,
    "settle_autonomous_sourcing_fit_judge_replay_batch",
  );
  assert.deepEqual(literalsAfter(settle, "p_kind not in ("), [
    ...autonomousFitJudgeReplaySettleKinds,
  ]);
  // The repair rejections the settle door accepts are the fit judge's own helper, which holds the domain's codes.
  const repairHelper = functionBody(
    fitJudgeMigration,
    "autonomous_sourcing_fit_repair_json_is_valid",
  );
  assert.deepEqual(
    sorted(literalsAfter(repairHelper, "(rejection.entry ->> 'code') in (")),
    sorted(autonomousSourcingFitRejectionCodes),
  );
  assert.ok(
    settle.includes(
      "private.autonomous_sourcing_fit_repair_json_is_valid(p_repair_rejections)",
    ),
  );
  assert.equal(autonomousFitJudgeReplayCallsPerProfileMaximum, 4);
  const request = functionBody(
    migration,
    "request_autonomous_sourcing_fit_judge_replay",
  );
  assert.ok(request.includes("n_calls := n_selected * 4;"));
  assert.ok(request.includes(`'${autonomousFitJudgeReplayJobType}'`));
  assert.ok(request.includes("'autonomous_sourcing.fit_judge_replay'"));
  const begin = functionBody(
    migration,
    "begin_autonomous_sourcing_fit_judge_replay_batch",
  );
  assert.ok(begin.includes(`'${autonomousFitJudgeReplayCapability}'`));
  assert.ok(
    begin.includes(`'${autonomousFitJudgeReplayIdempotencyKeyPrefix}'`),
  );
  for (const name of [
    "claim_autonomous_sourcing_fit_judge_replay",
    "pin_autonomous_sourcing_fit_judge_replay_brief",
    "finalize_autonomous_sourcing_fit_judge_replay",
  ]) {
    assert.ok(
      functionBody(migration, name).includes(
        `'${autonomousFitJudgeReplayJobType}'`,
      ),
      `${name} is fenced to the fit job type`,
    );
  }
  assert.ok(
    migration.includes(
      `job_runs_autonomous_sourcing_fit_judge_replay_shape_check check (\n    job_type <> '${autonomousFitJudgeReplayJobType}'`,
    ),
  );
  assert.equal(
    autonomousFitJudgeReplayCapability,
    "autonomous_sourcing_fit_judge_replay",
  );
});

test("the replaced spend helper keeps the batch judge's arm and the learning arm and adds the fit arm", () => {
  const spend = functionBody(
    migration,
    "autonomous_sourcing_replay_spend_between",
  );
  assert.ok(
    spend.includes(
      "run_row.capability = 'autonomous_sourcing_judgement_replay'",
    ),
  );
  assert.ok(spend.includes("'autonomous-sourcing-judge-replay:'"));
  assert.ok(
    spend.includes(
      "run_row.capability = 'autonomous_sourcing_learning_replay'",
    ),
  );
  assert.ok(spend.includes("'autonomous-sourcing-learning-replay:'"));
  assert.ok(spend.includes("replay_row.learning_cost_micro_usd"));
  assert.ok(
    spend.includes(
      `run_row.capability = '${autonomousFitJudgeReplayCapability}'`,
    ),
  );
  assert.ok(
    spend.includes(`'${autonomousFitJudgeReplayIdempotencyKeyPrefix}'`),
  );
  // The batch judge's arm leaves a fit replay to its own arm, and the fit arm names only a fit replay.
  assert.ok(spend.includes("replay_row.kind <> 'fit'"));
  assert.ok(spend.includes("replay_row.kind = 'fit'"));
  assert.equal(
    spend.match(/\bunion all\b/gu)?.length,
    2,
    "three arms, joined by two unions",
  );
});

test("the persona helper builds what the fit judge's begin door builds", () => {
  const block = (sql: string): string => {
    const start = sql.indexOf("'titles', version_row.spec_json -> 'titles'");
    const end = sql.indexOf(
      "'educationLevel', version_row.spec_json -> 'educationLevel')",
      start,
    );
    assert.ok(start >= 0 && end > start);
    return sql.slice(start, end).replace(/\s+/gu, " ");
  };
  assert.equal(
    block(
      functionBody(
        migration,
        "autonomous_sourcing_fit_judge_replay_persona_json",
      ),
    ),
    block(
      functionBody(
        fitJudgeMigration,
        "begin_autonomous_sourcing_fit_judgement",
      ),
    ),
  );
});

test("the selection helper wraps the batch judge's and reads no other table of decisions", () => {
  const eligible = functionBody(
    migration,
    "autonomous_sourcing_fit_judge_replay_eligible",
  );
  assert.ok(
    eligible.includes(
      "private.autonomous_sourcing_judge_replay_eligible(p_role_id, p_as_of)",
    ),
  );
  assert.ok(eligible.includes("eligible_row.exclusion = 'projection'"));
  assert.ok(eligible.includes("private.find_person_suppression"));
  assert.doesNotMatch(eligible, /autonomous_sourcing_review_decisions/u);
});

test("no door, helper or event of this migration names the willingness read or a text column", () => {
  assert.doesNotMatch(
    migration,
    /move_read|willingness|autonomous_sourcing_move/iu,
  );
  // The stored answer holds no text: no column of the results this migration adds is a text of the model's.
  assert.doesNotMatch(
    migration,
    /add column (?:fit_reason|fit_quote|fit_inference|fit_still_to_check)/u,
  );
  const results = migration.slice(
    migration.indexOf(
      "alter table app.autonomous_sourcing_judge_replay_results\n  add column",
    ),
    migration.indexOf(
      "comment on column app.autonomous_sourcing_judge_replay_results.fit_turns",
    ),
  );
  assert.deepEqual(
    [...results.matchAll(/add column (fit_[a-z_]+) ([a-z]+)/gu)].map(
      (match) => `${match[1]!} ${match[2]!}`,
    ),
    [
      "fit_turns smallint",
      "fit_inferred_count smallint",
      "fit_inferred_met_count smallint",
      "fit_rank smallint",
      "fit_confidence text",
    ],
  );
});
