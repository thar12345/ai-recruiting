import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  marketFitDefaults,
  marketFitFailureReasons,
  marketFitRanges,
  marketOpennessFreshDays,
  marketSignalSearchKinds,
} from "@provena/domain";

/**
 * PRO-657. The market fit thresholds, the days a score counts and the signal kinds a
 * search can keep are written in the domain package and in the CHECKs, defaults and
 * helpers of the market group migration. Nothing generates one from the other, so this
 * test reads the newest migration that defines each and fails when it differs from the
 * domain value. A new threshold or kind extends both together.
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

test("the policy numbers default to the domain's values", async () => {
  const sql = await newestMigrationContaining(
    "add column market_targets_per_cycle smallint",
  );
  const defaults = marketFitDefaults;
  for (const [column, type, value] of [
    ["market_targets_per_cycle", "smallint", defaults.targetsPerCycle],
    ["market_targets_max", "smallint", defaults.targetsMax],
    ["market_fit_min_headcount", "integer", defaults.minHeadcount],
    [
      "market_fit_headcount_max_age_days",
      "smallint",
      defaults.headcountMaxAgeDays,
    ],
  ] as const) {
    assert.ok(
      sql.includes(`add column ${column} ${type} not null default ${value}`),
      `${column} defaults to ${value}`,
    );
  }
  assert.ok(
    sql.includes(
      `policy_row.market_targets_per_cycle = ${defaults.targetsPerCycle} and policy_row.market_targets_max = ${defaults.targetsMax}\n        and policy_row.market_fit_min_headcount = ${defaults.minHeadcount}\n        and policy_row.market_fit_headcount_max_age_days = ${defaults.headcountMaxAgeDays}`,
    ),
    "the migration checks that every pinned version reads the defaults",
  );
});

test("the policy checks hold each number inside the domain's range", async () => {
  const sql = await newestMigrationContaining(
    "autonomous_sourcing_policy_versions_market_targets_check",
  );
  const ranges = marketFitRanges;
  assert.ok(
    sql.includes(
      `market_targets_per_cycle between ${ranges.targetsPerCycle[0]} and ${ranges.targetsPerCycle[1]} and market_targets_max between ${ranges.targetsMax[0]} and ${ranges.targetsMax[1]}`,
    ),
    "the per cycle and maximum numbers",
  );
  assert.ok(
    sql.includes(
      `market_fit_min_headcount between ${ranges.minHeadcount[0]} and ${ranges.minHeadcount[1]}\n    and market_fit_headcount_max_age_days between ${ranges.headcountMaxAgeDays[0]} and ${ranges.headcountMaxAgeDays[1]}`,
    ),
    "the headcount floor and its age",
  );
});

test("a score counts for the domain's days, in the SQL helper", async () => {
  const sql = await newestMigrationContaining(
    "create function private.market_openness_is_fresh",
  );
  assert.ok(
    sql.includes(
      `p_scored_on is not null and p_scored_on >= p_as_of - ${marketOpennessFreshDays};`,
    ),
  );
});

test("the first rule a company breaks is named as the domain names it, in order", async () => {
  const sql = await newestMigrationContaining(
    "create function private.market_company_fit",
  );
  const start = sql.indexOf("create function private.market_company_fit");
  const body = sql.slice(start, sql.indexOf("$function$;", start + 40));
  const named = Array.from(
    body.matchAll(/then '([a-z_]+)'/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(named, [...marketFitFailureReasons]);
});

test("a search keeps only the company-wide signal kinds the domain knows, in its order", async () => {
  const sql = await newestMigrationContaining(
    "autonomous_sourcing_searches_market_kinds_check",
  );
  const start = sql.indexOf("market_signal_kinds <@ array[");
  assert.notEqual(start, -1, "the kinds check is present");
  const kinds = Array.from(
    sql.slice(start, sql.indexOf("]", start)).matchAll(/'([a-z_]+)'/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(kinds, [...marketSignalSearchKinds]);
});

test("the order puts queue-first before the group and keeps the approval after it", async () => {
  const sql = await newestMigrationContaining(
    "create or replace function private.autonomous_sourcing_target_order",
    "queue_first_signal_at",
  );
  assert.ok(
    sql.includes(
      "ranked.queue_first desc,\n        ranked.group_rank nulls last,\n        ((ranked.approved_count + 1)::numeric / (ranked.decided_count + 2)) desc,",
    ),
    "queue-first sorts before the group, and the approval keeps its place after it",
  );
});

test("the claim holds the Role row before it writes a target, and the gate and the select read one room", async () => {
  const sql = await newestMigrationContaining(
    "create function private.autonomous_sourcing_market_room",
  );
  const claim = sql.slice(
    sql.indexOf("    perform 1 from app.companies as company_row"),
  );
  const lock = claim.indexOf("for no key update;");
  assert.notEqual(lock, -1, "the claim takes the Role row for no key update");
  assert.ok(
    claim.indexOf("for share;") < lock,
    "the Company is locked for share first, as the dispatch door and the build doors do",
  );
  assert.ok(
    lock <
      claim.indexOf(
        "insert into app.autonomous_sourcing_target_companies as target_row (",
      ),
    "before the first target it writes",
  );
  assert.ok(
    sql.includes("and room_row.room > 0"),
    "the candidates are empty when the group has no room",
  );
  assert.ok(
    sql.includes(
      "room := private.autonomous_sourcing_market_room(\n    cycle_record.role_id, cycle_record.policy_version_id);",
    ),
    "the select takes its room from the same helper",
  );
});
