import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  companySizeBandOf,
  companySizeBands,
  findTalentIntelligencePolicySetting,
  tenureBaselineClaimLimitMaximum,
  tenureBaselineClaimOutcomes,
  tenureBaselineClaimReasons,
  tenureBaselineExcludedMaximum,
  tenureBaselineLevels,
  tenureBaselineLoadOutcomes,
  tenureBaselineLoadPairMaximum,
  tenureBaselineMonthsMaximum,
  tenureBaselineStatuses,
  tenureBaselineStintCountMaximum,
  tenureBaselineWriteOutcomes,
  tenureBaselineWriteSkipReasons,
} from "@provena/domain";

/**
 * PRO-761. The tenure baseline doors' bounds and vocabularies are written in the domain package and as
 * literals in the talent intelligence tenure baselines migration: the size bands and their floors, the
 * outcomes, claim reasons and skip reasons, the most groups a claim returns and keys it excludes, the most
 * pairs a read answers, the longest stay and the largest count, and the six settings' limits. Nothing
 * generates one from the other, so this test reads the migration and fails when a literal differs from the
 * domain value. It also fails when a door could answer anything that names a person.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function tenureMigration(): Promise<string> {
  const name = (await readdir(migrationsUrl))
    .filter((entry) =>
      entry.endsWith("_talent_intelligence_tenure_baselines.sql"),
    )
    .sort()
    .at(-1);
  assert.ok(name, "the tenure baselines migration exists");
  return readFile(new URL(name, migrationsUrl), "utf8");
}

/** The body of a function, from its `create function` to its closing `$function$;`. */
function functionBody(sql: string, name: string): string {
  const start = sql.search(
    new RegExp(`create function private\\.${name}\\(`, "u"),
  );
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

/** The words of the `Closed outcomes: ...` sentence of a function's comment. */
function closedOutcomes(sql: string, signature: string): string[] {
  const comment = sql.slice(
    sql.indexOf(`comment on function private.${signature} is`),
  );
  const start = comment.indexOf("Closed outcomes: ") + 17;
  return comment.slice(start, comment.indexOf(".", start)).split(", ");
}

/** The first argument of each pair in every `jsonb_build_object(...)` call of a body. */
function builtKeys(body: string): string[] {
  const keys: string[] = [];
  const call = "pg_catalog.jsonb_build_object(";
  let from = 0;
  for (;;) {
    const at = body.indexOf(call, from);
    if (at === -1) return keys;
    let depth = 1;
    let index = at + call.length;
    let quoted = false;
    const arguments_: string[] = [];
    let current = "";
    for (; depth > 0; index += 1) {
      const character = body[index]!;
      if (character === "'") quoted = !quoted;
      if (!quoted) {
        if (character === "(") depth += 1;
        if (character === ")") depth -= 1;
        if (character === "," && depth === 1) {
          arguments_.push(current.trim());
          current = "";
          continue;
        }
      }
      if (depth > 0) current += character;
    }
    arguments_.push(current.trim());
    for (let position = 0; position < arguments_.length; position += 2) {
      const literal = /^'([A-Za-z_]+)'$/u.exec(arguments_[position]!);
      assert.ok(literal, `a built key is a literal: ${arguments_[position]}`);
      keys.push(literal[1]!);
    }
    from = at + call.length;
  }
}

test("each size band's floor in SQL is the domain's, with the band below it a different one", async () => {
  const body = functionBody(
    await tenureMigration(),
    "talent_company_size_band",
  );
  const branches = [
    ...body.matchAll(/when p_headcount >= (\d+) then '([a-z0-9_]+)'/gu),
  ].map((match) => [Number(match[1]), match[2]!] as const);
  assert.equal(branches.length, companySizeBands.length);
  assert.deepEqual(
    branches.map(([, band]) => band).sort(),
    [...companySizeBands].sort(),
    "every band has a branch",
  );
  for (const [floor, band] of branches) {
    assert.equal(companySizeBandOf(floor), band, `${band} starts at ${floor}`);
    if (floor > 0) {
      assert.notEqual(
        companySizeBandOf(floor - 1),
        band,
        `${band} does not include ${floor - 1}`,
      );
    }
  }
  assert.ok(
    branches.some(
      ([floor, band]) => floor === 0 && band === companySizeBands[0],
    ),
    "the first band starts at 0",
  );
});

test("the known size bands are the domain's", async () => {
  const body = functionBody(
    await tenureMigration(),
    "talent_company_size_band_is_known",
  );
  const list = /p_band in \(([^)]*)\)/u.exec(body);
  assert.ok(list, "the bands are listed");
  assert.deepEqual(
    [...list[1]!.matchAll(/'([a-z0-9_]+)'/gu)].map((match) => match[1]),
    [...companySizeBands],
  );
});

test("the outcomes each door answers and names are the domain's", async () => {
  const sql = await tenureMigration();
  const doors = [
    {
      body: "claim_tenure_baseline_groups",
      expected: tenureBaselineClaimOutcomes,
      signature: "claim_tenure_baseline_groups(date, integer, integer, text[])",
    },
    {
      body: "write_tenure_baselines",
      expected: tenureBaselineWriteOutcomes,
      signature: "write_tenure_baselines(integer, integer, jsonb)",
    },
    {
      body: "load_tenure_baselines",
      expected: tenureBaselineLoadOutcomes,
      signature: "load_tenure_baselines(uuid[], text[])",
    },
  ] as const;
  for (const door of doors) {
    assert.deepEqual(
      closedOutcomes(sql, door.signature),
      [...door.expected],
      `${door.body} names its outcomes`,
    );
    const body = functionBody(sql, door.body);
    const written = [...body.matchAll(/'([a-z_]+)'(?:::text)?/gu)]
      .map((match) => match[1]!)
      .filter((word) => (door.expected as readonly string[]).includes(word));
    assert.deepEqual(
      [...new Set(written)].sort(),
      [...door.expected].sort(),
      `${door.body} answers each outcome`,
    );
  }
});

test("the reasons a group is due and a write is skipped are the domain's", async () => {
  const sql = await tenureMigration();
  const claim = functionBody(sql, "claim_tenure_baseline_groups");
  const reasonBlock =
    /case\s+when stored_row\.key is not null and stored_row\.rule_version > p_rule_version then null([\s\S]*?)end as reason/u.exec(
      claim,
    );
  assert.ok(reasonBlock, "the reason is chosen in one case");
  assert.deepEqual(
    [...reasonBlock[1]!.matchAll(/then '([a-z_]+)'/gu)].map(
      (match) => match[1],
    ),
    ["empty", "missing", "rule_changed", "policy_changed", "inputs_changed"],
  );
  assert.deepEqual(
    [...tenureBaselineClaimReasons].sort(),
    [
      "empty",
      "missing",
      "rule_changed",
      "policy_changed",
      "inputs_changed",
    ].sort(),
  );
  const write = functionBody(sql, "write_tenure_baselines");
  assert.deepEqual(
    [
      ...new Set(
        [...write.matchAll(/'reason', '([a-z_]+)'/gu)].map((match) => match[1]),
      ),
    ].sort(),
    [...tenureBaselineWriteSkipReasons].sort(),
  );
});

test("the table's levels and statuses are the domain's", async () => {
  const sql = await tenureMigration();
  for (const [column, expected] of [
    ["level", tenureBaselineLevels],
    ["status", tenureBaselineStatuses],
  ] as const) {
    const list = new RegExp(`check \\(${column} in \\(([^)]*)\\)\\)`, "u").exec(
      sql,
    );
    assert.ok(list, `${column} is checked against a list`);
    assert.deepEqual(
      [...list[1]!.matchAll(/'([a-z_]+)'/gu)].map((match) => match[1]),
      [...expected],
    );
  }
});

test("the bounds of the doors and the table are the domain's", async () => {
  const sql = await tenureMigration();
  const claim = functionBody(sql, "claim_tenure_baseline_groups");
  const write = functionBody(sql, "write_tenure_baselines");
  const load = functionBody(sql, "load_tenure_baselines");
  assert.equal(
    Number(/p_limit not between 1 and (\d+)/u.exec(claim)?.[1]),
    tenureBaselineClaimLimitMaximum,
  );
  assert.equal(
    Number(/cardinality\(p_excluded\) > ([1-9]\d+)/u.exec(claim)?.[1]),
    tenureBaselineExcludedMaximum,
  );
  assert.equal(
    Number(
      /jsonb_array_length\(p_baselines\) not between 1 and (\d+)/u.exec(
        write,
      )?.[1],
    ),
    tenureBaselineClaimLimitMaximum,
  );
  assert.equal(
    Number(
      /cardinality\(p_market_company_ids\) not between 1 and (\d+)/u.exec(
        load,
      )?.[1],
    ),
    tenureBaselineLoadPairMaximum,
  );
  assert.equal(
    Number(/span_row\.months between 1 and (\d+)/u.exec(sql)?.[1]),
    tenureBaselineMonthsMaximum,
  );
  assert.equal(
    Number(/check \(median_months between 1 and (\d+)\)/u.exec(sql)?.[1]),
    tenureBaselineMonthsMaximum,
  );
  assert.equal(
    Number(
      /career_facts_json_integer\(\s*element_row\.value -> 'medianMonths', 1, (\d+)\)/u.exec(
        write,
      )?.[1],
    ),
    tenureBaselineMonthsMaximum,
  );
  assert.equal(
    Number(/check \(stint_count between 1 and (\d+)\)/u.exec(sql)?.[1]),
    tenureBaselineStintCountMaximum,
  );
  assert.equal(
    Number(
      /career_facts_json_integer\(element_row\.value -> 'stintCount', 1, (\d+)\)/u.exec(
        write,
      )?.[1],
    ),
    tenureBaselineStintCountMaximum,
  );
  for (const body of [claim, write]) {
    assert.ok(
      body.includes("p_rule_version not between 1 and 32767"),
      "the rule version is a smallint",
    );
  }
});

test("each setting's column check is its limit in the domain", async () => {
  const sql = await tenureMigration();
  const checks = [
    ["tenure_min_company_check", "tenure_baseline_min_company_stints"],
    ["tenure_min_band_check", "tenure_baseline_min_size_band_stints"],
    ["tenure_max_age_check", "tenure_baseline_max_age_years"],
    ["tenure_typical_check", "tenure_typical_from_percent"],
    ["tenure_longer_check", "tenure_longer_from_percent"],
    ["tenure_much_longer_check", "tenure_much_longer_from_percent"],
  ] as const;
  for (const [suffix, key] of checks) {
    const name = `talent_intelligence_policy_versions_${suffix}`;
    assert.ok(name.length < 63, `${name} fits an identifier`);
    const match = new RegExp(
      `add constraint ${name} check \\(\\s*${key} between (\\d+) and (\\d+)\\)`,
      "u",
    ).exec(sql);
    assert.ok(match, `${name} checks ${key}`);
    const setting = findTalentIntelligencePolicySetting(key);
    assert.ok(setting, `${key} is in the catalogue`);
    assert.deepEqual(
      [Number(match[1]), Number(match[2])],
      [setting.minimum, setting.maximum],
    );
  }
  const minimums = checks
    .slice(0, 2)
    .map(([, key]) => findTalentIntelligencePolicySetting(key)!.minimum);
  assert.deepEqual(minimums, [10, 10], "no minimum can go below ten stays");
});

test("no door can answer a key that names a person, a title or an employer", async () => {
  const sql = await tenureMigration();
  const allowed = new Set([
    "key",
    "level",
    "marketCompanyId",
    "sizeBand",
    "functionKey",
    "reason",
    "fingerprint",
    "histogram",
    "minCompanyStints",
    "minSizeBandStints",
    "maxAgeYears",
    "typicalFromPercent",
    "longerFromPercent",
    "muchLongerFromPercent",
    "tracked",
    "company",
    "sizeBandBaseline",
    "status",
    "medianMonths",
    "stintCount",
    "computedOn",
  ]);
  for (const name of [
    "claim_tenure_baseline_groups",
    "write_tenure_baselines",
    "load_tenure_baselines",
  ]) {
    const body = functionBody(sql, name);
    const keys = builtKeys(body);
    assert.ok(keys.length > 0 || name === "write_tenure_baselines");
    for (const key of keys) {
      assert.ok(allowed.has(key), `${name} answers ${key}`);
    }
    for (const word of ["full_name", "employer_name", "title,", "linkedin"]) {
      assert.ok(!body.includes(word), `${name} never reads ${word}`);
    }
  }
  const write = functionBody(sql, "write_tenure_baselines");
  assert.ok(!write.includes("person_"), "the write door reads no person");
  const load = functionBody(sql, "load_tenure_baselines");
  assert.ok(!load.includes("person_"), "the read door reads no person");
});
