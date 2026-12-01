import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  companyAsOfEarliestDay,
  companyAsOfFunctionKeys,
  companyAsOfNeutralRoundTypes,
  companyAsOfOutcomes,
  companyAsOfPairMaximum,
  companyAsOfStages,
  companyStageOfRoundType,
  defaultMarketSignalRulesDocument,
  findTalentIntelligencePolicySetting,
  marketHeadcountProviders,
  talentFunctionKeys,
} from "@provena/domain";

/**
 * PRO-758. The company as of door's bounds and vocabularies are written in the domain package and as
 * literals in the talent intelligence company as of migration: the most pairs a read answers, the earliest
 * day, the providers whose points are read, the team the door refuses, the outcomes it answers and the
 * three settings with their defaults and limits. The stages a round type can set are written in the domain
 * and must stay inside the tracker's own list of round types. Nothing generates one from the other, so
 * this test reads the migration and fails when a literal differs from the domain value.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function asOfMigration(): Promise<string> {
  const name = (await readdir(migrationsUrl))
    .filter((entry) => entry.endsWith("_talent_intelligence_company_as_of.sql"))
    .sort()
    .at(-1);
  assert.ok(name, "the company as of migration exists");
  return readFile(new URL(name, migrationsUrl), "utf8");
}

/** The body of the door, up to its closing `$function$`. */
function doorBody(sql: string): string {
  const start = sql.search(
    /create function private\.load_market_company_as_of\(/u,
  );
  assert.notEqual(start, -1, "the door is created");
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, "the door ends");
  return sql.slice(start, end);
}

/** The words of the `Closed outcomes: ...` sentence of the door's comment. */
function closedOutcomes(sql: string): string[] {
  const comment = sql.slice(
    sql.indexOf("comment on function private.load_market_company_as_of("),
  );
  const start = comment.indexOf("Closed outcomes: ") + 17;
  return comment.slice(start, comment.indexOf(".", start)).split(", ");
}

test("the most pairs a read answers is the domain's", async () => {
  const body = doorBody(await asOfMigration());
  const match =
    /cardinality\(p_market_company_ids\) not between 1 and (\d+)/u.exec(body);
  assert.ok(match, "the pair range is written");
  assert.equal(Number(match[1]), companyAsOfPairMaximum);
});

test("the earliest day a read answers is the domain's", async () => {
  const body = doorBody(await asOfMigration());
  assert.ok(
    body.includes(`day_row.value < date '${companyAsOfEarliestDay}'`),
    "the door refuses a day before the earliest",
  );
  assert.deepEqual(
    [...body.matchAll(/date '(\d{4}-\d{2}-\d{2})'/gu)].map((match) => match[1]),
    [companyAsOfEarliestDay],
    "no other day is written in the door",
  );
});

test("the providers whose points are read are the domain's", async () => {
  const body = doorBody(await asOfMigration());
  const values =
    /cross join \(values ((?:\('[a-z]+'\)(?:, )?)+)\) as provider_row/u.exec(
      body,
    );
  assert.ok(values, "the providers are listed");
  assert.deepEqual(
    [...values[1]!.matchAll(/'([a-z]+)'/gu)].map((match) => match[1]),
    [...marketHeadcountProviders],
  );
});

test("the door refuses the team other and only the closed list", async () => {
  const body = doorBody(await asOfMigration());
  assert.ok(body.includes("function_row.value = 'other'"));
  assert.ok(
    body.includes("private.talent_role_function_is_known(function_row.value)"),
  );
  assert.deepEqual(
    [...companyAsOfFunctionKeys],
    talentFunctionKeys.filter((key) => key !== "other"),
  );
});

test("the outcomes the door answers and names are the domain's", async () => {
  const sql = await asOfMigration();
  assert.deepEqual(closedOutcomes(sql), [...companyAsOfOutcomes]);
  const written = [...doorBody(sql).matchAll(/'([a-z_]+)'::text/gu)].map(
    (match) => match[1]!,
  );
  assert.deepEqual(
    [...new Set(written)].sort(),
    [...companyAsOfOutcomes].sort(),
  );
});

test("the door answers company objects with the keys the domain's history carries", async () => {
  const body = doorBody(await asOfMigration());
  for (const key of [
    "marketCompanyId",
    "trackingStatus",
    "listedOn",
    "fundingStoredOn",
    "rounds",
    "headcountPoints",
    "functionMonths",
  ]) {
    assert.ok(body.includes(`'${key}',`), `${key} is written`);
  }
  assert.ok(body.includes("coalesce(market_row.tracking_status, 'untracked')"));
});

test("the door names none of the sourcing checklist's own company tables", async () => {
  const body = doorBody(await asOfMigration());
  for (const forbidden of [
    "company_facts",
    "company_headcount_history",
    "company_funding_rounds",
  ]) {
    assert.ok(!body.includes(forbidden), `${forbidden} is not named`);
  }
});

test("every round type that sets a stage is in the tracker's own list of round types", () => {
  const tracker = new Set(
    defaultMarketSignalRulesDocument.stalledFunding.roundTokens,
  );
  const staged = companyAsOfStages.filter((stage) => stage !== "public");
  assert.ok(staged.length > 0);
  for (const stage of staged) {
    assert.equal(companyStageOfRoundType(stage), stage);
    assert.ok(tracker.has(stage), `${stage} is a tracker round type`);
  }
  for (const neutral of companyAsOfNeutralRoundTypes) {
    assert.ok(!tracker.has(neutral), `${neutral} sets no stage`);
    assert.equal(companyStageOfRoundType(neutral), "neutral");
  }
});

test("the three settings have the domain's defaults, limits and column checks", async () => {
  const sql = await asOfMigration();
  const settings = [
    {
      key: "company_as_of_headcount_tolerance_months",
      check: "talent_intelligence_policy_versions_as_of_tolerance_check",
      type: "smallint",
    },
    {
      key: "company_early_joiner_headcount_under",
      check: "talent_intelligence_policy_versions_early_headcount_check",
      type: "integer",
    },
    {
      key: "company_early_joiner_before_stage_rank",
      check: "talent_intelligence_policy_versions_early_stage_check",
      type: "smallint",
    },
  ];
  for (const { key, check, type } of settings) {
    const entry = findTalentIntelligencePolicySetting(key);
    assert.ok(entry, `${key} has a domain entry`);
    assert.equal(entry.ticket, "PRO-758");
    assert.ok(
      sql.includes(
        `add column ${key} ${type} not null default ${entry.default}`,
      ),
      `${key} defaults to ${entry.default}`,
    );
    assert.ok(
      new RegExp(
        `add constraint ${check} check \\(\\s*${key} between ${entry.minimum} and ${entry.maximum}\\)`,
        "u",
      ).test(sql),
      `${key} is checked between ${entry.minimum} and ${entry.maximum}`,
    );
    assert.ok(
      sql.includes(`'${key}', 'integer', ${entry.minimum}, ${entry.maximum})`),
      `${key} has its limits row`,
    );
    assert.ok(check.length < 63, `${check} is under the identifier limit`);
  }
});

test("the stage rank setting spans the stage list and its default is series C", () => {
  const rank = findTalentIntelligencePolicySetting(
    "company_early_joiner_before_stage_rank",
  );
  assert.ok(rank);
  assert.equal(rank.minimum, 1);
  assert.equal(rank.maximum, companyAsOfStages.length);
  assert.equal(companyAsOfStages[rank.default - 1], "series_c");
});
