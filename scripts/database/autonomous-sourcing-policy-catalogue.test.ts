import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingPolicyPairRules,
  autonomousSourcingPolicyProblemCodes,
  autonomousSourcingPolicySettings,
  defaultMarketSignalRules,
  parseMarketSignalRules,
} from "@provena/domain";
import {
  autonomousSourcingPolicyReasonMaximum,
  autonomousSourcingPolicyRequestProblemCodes,
} from "@provena/contracts";

/**
 * PRO-659. The autonomous sourcing settings, their defaults and the limits an operator may move them
 * between are written in the domain package, in the policy table's columns and checks, and as literals in
 * the policy changes migration. Nothing generates one from the other, so this test reads the migrations
 * and fails when a column has no entry, an entry has no column, a default or a limit differs, or a limit
 * lies outside the column's own check. A column added by a later ticket fails here until it has an entry
 * and a bound, which is also what makes the operator door refuse every change until it has one.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function migrations(): Promise<
  readonly { readonly name: string; readonly sql: string }[]
> {
  const names = (await readdir(migrationsUrl))
    .filter((entry) => entry.endsWith(".sql"))
    .sort();
  return Promise.all(
    names.map(async (name) => ({
      name,
      sql: await readFile(new URL(name, migrationsUrl), "utf8"),
    })),
  );
}

async function changesMigration(): Promise<string> {
  const found = (await migrations()).filter(({ name }) =>
    name.endsWith("_autonomous_sourcing_policy_changes.sql"),
  );
  assert.equal(found.length, 1, "the policy changes migration exists once");
  return found[0]!.sql;
}

/** The body of one function the migration creates, up to its closing `$function$`. */
function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`create function private.${name}(`);
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

/** The text between the parenthesis that opens at `open` and its match. */
function balanced(text: string, open: number): string {
  assert.equal(text[open], "(");
  let depth = 0;
  let inQuote = false;
  for (let index = open; index < text.length; index += 1) {
    const character = text[index];
    if (character === "'") inQuote = !inQuote;
    if (inQuote) continue;
    if (character === "(") depth += 1;
    if (character === ")") {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, index);
    }
  }
  assert.fail("an unbalanced parenthesis");
}

interface PolicyColumn {
  readonly defaultText: string | null;
  readonly name: string;
}

/**
 * Every column of the policy table and the checks written for it, read from the migrations that create
 * and alter it. The seeded version's four values are its defaults, because the foundation migration
 * writes them as a row instead of as column defaults.
 */
async function policyTable(): Promise<{
  readonly checks: readonly string[];
  readonly columns: readonly PolicyColumn[];
}> {
  const columns: PolicyColumn[] = [];
  const checks: string[] = [];
  for (const { name, sql } of await migrations()) {
    if (name.endsWith("_autonomous_sourcing_foundation.sql")) {
      const start = sql.indexOf(
        "create table app.autonomous_sourcing_policy_versions (",
      );
      assert.notEqual(start, -1);
      const body = balanced(sql, sql.indexOf("(", start));
      for (const match of body.matchAll(
        /^ {2}([a-z_]+) (?:bigint|smallint|integer|jsonb|uuid|text|timestamptz)\b/gmu,
      )) {
        columns.push({ defaultText: null, name: match[1]! });
      }
      for (const match of body.matchAll(/ check \(/gu)) {
        checks.push(balanced(body, match.index + match[0].length - 1));
      }
      const seed = sql.match(
        /insert into app\.autonomous_sourcing_policy_versions \(\s*id, version_number, origin, cycle_cap_micro_usd, monthly_role_cap_micro_usd,\s*profiles_per_company, companies_per_cycle\s*\) values \(\s*'[^']+', 1, 'migration',\s*(\d+), (\d+), (\d+), (\d+)\s*\)/u,
      );
      assert.ok(seed, "the foundation seeds version 1");
      const seeded = new Map([
        ["cycle_cap_micro_usd", seed[1]!],
        ["monthly_role_cap_micro_usd", seed[2]!],
        ["profiles_per_company", seed[3]!],
        ["companies_per_cycle", seed[4]!],
      ]);
      for (let index = 0; index < columns.length; index += 1) {
        const seededValue = seeded.get(columns[index]!.name);
        if (seededValue !== undefined) {
          columns[index] = { ...columns[index]!, defaultText: seededValue };
        }
      }
    }
    for (const statement of sql.matchAll(
      /alter table app\.autonomous_sourcing_policy_versions\n([\s\S]*?);\n/gu,
    )) {
      const text = statement[1]!;
      for (const match of text.matchAll(
        /add column ([a-z_]+) (?:bigint|smallint|integer|jsonb) not null default\s+('(?:[^']|'')*'::jsonb|\d+)/gu,
      )) {
        columns.push({ defaultText: match[2]!, name: match[1]! });
      }
      for (const match of text.matchAll(/add constraint [a-z_]+ check \(/gu)) {
        checks.push(balanced(text, match.index + match[0].length - 1));
      }
    }
  }
  return { checks, columns };
}

const metadataColumns = [
  "id",
  "version_number",
  "origin",
  "created_by_member_id",
  "change_reason",
  "created_at",
] as const;

/** The least and greatest value a column's own checks allow, by column. */
function columnBounds(
  checks: readonly string[],
): ReadonlyMap<string, { minimum: number; maximum: number }> {
  const bounds = new Map<string, { minimum: number; maximum: number }>();
  const set = (column: string, minimum: number, maximum: number) => {
    const known = bounds.get(column);
    assert.equal(known, undefined, `${column} has one bound`);
    bounds.set(column, { minimum, maximum });
  };
  for (const check of checks) {
    for (const match of check.matchAll(
      /\b([a-z_]+) between (\d+) and (\d+)\b/gu,
    )) {
      set(match[1]!, Number(match[2]), Number(match[3]));
    }
    for (const match of check.matchAll(/\b([a-z_]+) > 0\b/gu)) {
      set(match[1]!, 1, Number.MAX_SAFE_INTEGER);
    }
  }
  return bounds;
}

test("every policy column has a catalogue entry, and the catalogue has no other entry", async () => {
  const { columns } = await policyTable();
  const names = columns
    .map((column) => column.name)
    .filter((name) => !(metadataColumns as readonly string[]).includes(name));
  assert.deepEqual(
    names,
    autonomousSourcingPolicySettings.map((setting) => setting.key),
  );
  assert.equal(names.length, 36);
  assert.equal(
    columns.length,
    metadataColumns.length + autonomousSourcingPolicySettings.length,
  );
  assert.ok(
    (await changesMigration()).includes(
      `if column_total <> ${columns.length} then`,
    ),
    "the migration's self-check counts the same columns",
  );
});

test("every default is the column's own default, and the seeded version's", async () => {
  const { columns } = await policyTable();
  for (const setting of autonomousSourcingPolicySettings) {
    const column = columns.find(({ name }) => name === setting.key);
    assert.ok(
      column?.defaultText !== null && column !== undefined,
      setting.key,
    );
    if (setting.kind === "integer") {
      assert.equal(Number(column.defaultText), setting.default, setting.key);
    } else {
      const rules: unknown = JSON.parse(
        column
          .defaultText!.replace(/^'/u, "")
          .replace(/'::jsonb$/u, "")
          .replaceAll("''", "'"),
      );
      assert.deepEqual(rules, defaultMarketSignalRules);
      assert.deepEqual(setting.default, defaultMarketSignalRules);
      assert.notEqual(parseMarketSignalRules(rules), null);
    }
  }
});

test("the migration's limits are the catalogue's, in the same order", async () => {
  const body = functionBody(
    await changesMigration(),
    "autonomous_sourcing_policy_limits",
  );
  const rows = Array.from(
    body.matchAll(
      /\((\d+), '([a-z_]+)', '(integer|rules)', (\d+|null), (\d+|null)\)/gu,
    ),
    (match) => ({
      key: match[2]!,
      kind: match[3]!,
      maximum: match[5] === "null" ? null : Number(match[5]),
      minimum: match[4] === "null" ? null : Number(match[4]),
      ordinal: Number(match[1]),
    }),
  );
  assert.deepEqual(
    rows,
    autonomousSourcingPolicySettings.map((setting, index) => ({
      key: setting.key,
      kind: setting.kind,
      maximum: setting.kind === "integer" ? setting.maximum : null,
      minimum: setting.kind === "integer" ? setting.minimum : null,
      ordinal: index + 1,
    })),
  );
});

test("every limit lies inside the column's own check", async () => {
  const { checks } = await policyTable();
  const bounds = columnBounds(checks);
  for (const setting of autonomousSourcingPolicySettings) {
    if (setting.kind !== "integer") continue;
    const column = bounds.get(setting.key);
    assert.ok(column, `${setting.key} has a check`);
    assert.ok(
      setting.minimum >= column.minimum,
      `${setting.key} minimum ${setting.minimum} is inside the check`,
    );
    assert.ok(
      setting.maximum <= column.maximum,
      `${setting.key} maximum ${setting.maximum} is inside the check`,
    );
  }
  assert.ok(
    checks.some((check) =>
      check.includes(
        "private.market_signal_rules_are_valid(market_signal_rules_json)",
      ),
    ),
    "the rules column is held by the rules validator",
  );
  assert.deepEqual(
    bounds.get("market_backfill_daily_limit_micro_usd"),
    { maximum: Number.MAX_SAFE_INTEGER, minimum: 1 },
    "the backfill limit's check is positive, so the operator's minimum is 1 and not 0",
  );
});

test("the rules between two settings are the same list, in the same order", async () => {
  const body = functionBody(
    await changesMigration(),
    "autonomous_sourcing_policy_setting_problems",
  );
  const pairs = Array.from(
    body.matchAll(/\((\d), '([a-z_]+)', '([a-z_]+)',\s*'([a-z_]+)'\)/gu),
    (match) => ({
      code: match[4],
      lower: match[2],
      ordinal: Number(match[1]),
      upper: match[3],
    }),
  );
  assert.deepEqual(
    pairs,
    autonomousSourcingPolicyPairRules.map((rule, index) => ({
      code: rule.code,
      lower: rule.lower,
      ordinal: index + 1,
      upper: rule.upper,
    })),
  );
  const exempt = autonomousSourcingPolicyPairRules.filter(
    (rule) => rule.zeroUpperSwitchesOff,
  );
  assert.deepEqual(
    exempt.map((rule) => rule.code),
    ["market_targets_per_cycle_above_max"],
  );
  assert.ok(
    body.includes(
      "and not (pair_row.problem_code = 'market_targets_per_cycle_above_max'",
    ),
    "the database leaves 0 alone for the one rule that switches a feature off",
  );
});

test("the database names problems with the domain's codes", async () => {
  const body = functionBody(
    await changesMigration(),
    "autonomous_sourcing_policy_setting_problems",
  );
  const codes = new Set(
    Array.from(
      body.matchAll(/'([a-z_]+)'::text,\s*(?:null::numeric|limit_row)/gu),
      (match) => match[1]!,
    ),
  );
  for (const rule of autonomousSourcingPolicyPairRules) codes.add(rule.code);
  assert.deepEqual(
    [...codes].sort(),
    [...autonomousSourcingPolicyProblemCodes].sort(),
  );
});

test("the operator door refuses a request with the contract's codes and its reason limit", async () => {
  const body = functionBody(
    await changesMigration(),
    "set_autonomous_sourcing_policy",
  );
  const codes = Array.from(
    body.matchAll(/'code', '([a-z_]+_invalid)'/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(
    [...new Set(codes)].sort(),
    [...autonomousSourcingPolicyRequestProblemCodes].sort(),
  );
  assert.ok(
    body.includes(
      `pg_catalog.char_length(p_reason) > ${autonomousSourcingPolicyReasonMaximum}`,
    ),
  );
  assert.ok(
    (await changesMigration()).includes(
      `pg_catalog.char_length(change_reason) <= ${autonomousSourcingPolicyReasonMaximum}`,
    ),
    "the table holds the same limit",
  );
});
