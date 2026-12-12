import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingAdvanceWaitStates,
  autonomousSourcingReviewReasonCodes,
  autonomousSourcingStageRoundOrder,
  autonomousSourcingStageVerdicts,
  autonomousSourcingTargetListBuildCycleStartOutcomes,
  autonomousSourcingTargetStatusReasons,
} from "@provena/domain";

/**
 * PRO-672. The company stage rule's round order, its verdicts, the status reasons it
 * writes and the wait state and cycle start outcome that refuse a Role are written in
 * the domain package and as literals in the stage migration. Nothing generates one from
 * the other, so this test reads the migration and fails when a literal differs from the
 * domain value.
 */

const migrations = new URL("../../supabase/migrations/", import.meta.url);

async function stageMigration(): Promise<string> {
  const name = (await readdir(migrations)).find((entry) =>
    entry.endsWith("_autonomous_sourcing_company_stage.sql"),
  );
  assert.ok(name, "the company stage migration exists");
  return readFile(new URL(name, migrations), "utf8");
}

function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`create function private.${name}(`);
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

test("the round rank lists exactly the domain's rounds, earliest first", async () => {
  const body = functionBody(
    await stageMigration(),
    "autonomous_sourcing_stage_round_rank",
  );
  const list = /array\[([^\]]+)\]/u.exec(body)?.[1];
  assert.ok(list, "the round array is present");
  assert.deepEqual(
    Array.from(list.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!),
    [...autonomousSourcingStageRoundOrder],
  );
});

test("the SQL verdict returns exactly the domain's verdicts", async () => {
  const body = functionBody(
    await stageMigration(),
    "autonomous_sourcing_stage_verdict",
  );
  const verdicts = new Set(
    Array.from(
      body.matchAll(/(?:return|then|else) (?:case when [^']*)?'([a-z_]+)'/gu),
      (match) => match[1]!,
    ),
  );
  assert.deepEqual(
    [...verdicts].sort(),
    [...autonomousSourcingStageVerdicts].sort(),
  );
});

test("every verdict but below is a status reason the table accepts, and the cluster reason too", async () => {
  const sql = await stageMigration();
  const check =
    /autonomous_sourcing_target_companies_status_reason_check check \(\s*status_reason is null or status_reason in \(([^)]+)\)/u.exec(
      sql,
    )?.[1];
  assert.ok(check, "the status reason check is widened");
  const reasons = Array.from(
    check.matchAll(/'([a-z_]+)'/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(reasons, [...autonomousSourcingTargetStatusReasons]);
  for (const verdict of autonomousSourcingStageVerdicts) {
    assert.equal(
      (reasons as readonly string[]).includes(verdict),
      verdict !== "below",
    );
  }
});

test("the state read and the builds table carry client_stage_unknown, as the domain names it", async () => {
  const sql = await stageMigration();
  assert.ok(
    (autonomousSourcingAdvanceWaitStates as readonly string[]).includes(
      "client_stage_unknown",
    ),
  );
  assert.ok(
    (
      autonomousSourcingTargetListBuildCycleStartOutcomes as readonly string[]
    ).includes("client_stage_unknown"),
  );
  assert.match(
    functionBody(sql, "autonomous_sourcing_advance_state"),
    /found_state := 'client_stage_unknown'/u,
  );
  // A later migration may widen the check again, so the newest one that writes it holds the list.
  const names = (await readdir(migrations))
    .filter((entry) => entry.endsWith(".sql"))
    .sort()
    .reverse();
  let checkSql = sql;
  for (const name of names) {
    const candidate = await readFile(new URL(name, migrations), "utf8");
    if (
      candidate.includes(
        "autonomous_sourcing_target_list_builds_outcome_check check (",
      )
    ) {
      checkSql = candidate;
      break;
    }
  }
  const outcomes =
    /autonomous_sourcing_target_list_builds_outcome_check check \([\s\S]*?cycle_start_outcome in \(([^)]+)\)/u.exec(
      checkSql,
    )?.[1];
  assert.ok(outcomes, "the builds outcome check is widened");
  assert.deepEqual(
    Array.from(outcomes.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!),
    [...autonomousSourcingTargetListBuildCycleStartOutcomes],
  );
});

test("the company too strong pick is in the reject list of the helper and nowhere on the approve side", async () => {
  const sql = await stageMigration();
  assert.ok(
    (autonomousSourcingReviewReasonCodes as readonly string[]).includes(
      "company_too_strong",
    ),
  );
  const reject =
    /\$autonomous_reject_picks\$([a-z_,]+)\$autonomous_reject_picks\$/u.exec(
      sql,
    )?.[1];
  const approve =
    /\$autonomous_approve_picks\$([a-z_,]+)\$autonomous_approve_picks\$/u.exec(
      sql,
    )?.[1];
  assert.ok(reject?.split(",").includes("company_too_strong"));
  assert.ok(!approve?.split(",").includes("company_too_strong"));
});

test("an Exa lookup reserves the price of one company lookup and a growth read 50 milli-credits", async () => {
  const sql = await stageMigration();
  for (const name of [
    "begin_autonomous_sourcing_stage_lookup",
    "begin_client_company_stage_lookup",
  ]) {
    const body = functionBody(sql, name);
    assert.match(body, /\{"numResults": 5\}/u);
    assert.match(body, /market_credit_price_micro_usd::numeric \* 50 \/ 1000/u);
  }
});
