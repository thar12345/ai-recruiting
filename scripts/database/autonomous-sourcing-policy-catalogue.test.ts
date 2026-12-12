import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingPolicyPairRules,
  autonomousSourcingPolicyProblemCodes,
  autonomousSourcingPolicySettings,
  defaultMarketSignalRulesDocument,
  parseMarketSignalRulesDocument,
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

async function migrationNamed(suffix: string): Promise<string> {
  const found = (await migrations()).filter(({ name }) =>
    name.endsWith(suffix),
  );
  assert.equal(found.length, 1, `${suffix} exists once`);
  return found[0]!.sql;
}

const changesMigration = () =>
  migrationNamed("_autonomous_sourcing_policy_changes.sql");
const remainingLimitsMigration = () =>
  migrationNamed("_autonomous_sourcing_policy_remaining_limits.sql");
const personaModeMigration = () =>
  migrationNamed("_autonomous_sourcing_persona_mode.sql");

/** The body of one function the migration creates, up to its closing `$function$`. */
function functionBody(sql: string, name: string): string {
  const start = sql.search(
    new RegExp(`create (?:or replace )?function private\\.${name}\\(`, "u"),
  );
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

/** The newest migration's body of a function, which is the one in force. */
async function latestFunctionBody(name: string): Promise<string> {
  const pattern = new RegExp(
    `create (?:or replace )?function private\\.${name}\\(`,
    "u",
  );
  const defining = (await migrations()).filter(({ sql }) => pattern.test(sql));
  assert.ok(defining.length > 0, `${name} is created`);
  return functionBody(defining.at(-1)!.sql, name);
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
      // A date column has no default: null is how the setting reads while it is unset.
      for (const match of text.matchAll(
        /add column ([a-z_]+) (?:(?:bigint|smallint|integer|jsonb|boolean) not null default\s+('(?:[^']|'')*'::jsonb|\d+|true|false)|date(?=,|$))/gmu,
      )) {
        columns.push({ defaultText: match[2] ?? "null", name: match[1]! });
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
  assert.equal(names.length, 55);
  assert.equal(
    columns.length,
    metadataColumns.length + autonomousSourcingPolicySettings.length,
  );
  // Each migration that adds a column counts the table before and after, so its own number stays the
  // one it wrote while the table grows.
  assert.ok(
    (await changesMigration()).includes("if column_total <> 42 then"),
    "the first migration's self-check counts the columns it bounds",
  );
  const remaining = await remainingLimitsMigration();
  assert.ok(
    remaining.includes("if column_total <> 42 then"),
    "the second migration counts the same columns before it adds one",
  );
  assert.ok(
    remaining.includes("not attribute_row.attisdropped) <> 43"),
    "and the columns after it",
  );
  const persona = await personaModeMigration();
  assert.ok(
    persona.includes("if column_total <> 43 then"),
    "the persona mode migration counts the columns it finds",
  );
  assert.ok(
    persona.includes(
      `attribute_row.attnum > 0 and not attribute_row.attisdropped) <> ${columns.length}`,
    ),
    "and the columns it leaves",
  );
  assert.ok(
    persona.includes("autonomous_sourcing_policy_limits()) <> 55"),
    "and the 55 limits",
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
    } else if (setting.kind === "switch") {
      assert.equal(column.defaultText, String(setting.default), setting.key);
    } else if (setting.kind === "date") {
      assert.equal(column.defaultText, "null", setting.key);
      assert.equal(setting.default, null, setting.key);
    } else {
      const rules: unknown = JSON.parse(
        column
          .defaultText!.replace(/^'/u, "")
          .replace(/'::jsonb$/u, "")
          .replaceAll("''", "'"),
      );
      assert.deepEqual(rules, defaultMarketSignalRulesDocument);
      assert.deepEqual(setting.default, defaultMarketSignalRulesDocument);
      assert.notEqual(parseMarketSignalRulesDocument(rules), null);
    }
  }
});

test("the limits in force are the catalogue's, in the same order", async () => {
  const body = await latestFunctionBody("autonomous_sourcing_policy_limits");
  const rows = Array.from(
    body.matchAll(
      /\((\d+), '([a-z_]+)', '(integer|rules|switch|date)', (\d+|null), (\d+|null)\)/gu,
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
  const body = await latestFunctionBody(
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
  const body = await latestFunctionBody(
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
  const body = await latestFunctionBody("set_autonomous_sourcing_policy");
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

test("the learning examples stop where the active learning prompt's output schema stops, and the lines setting caps the whole list", async () => {
  const sql = await migrationNamed(
    "20261121232126_autonomous_sourcing_learning_prompt.sql",
  );
  const literal =
    /expected_schema constant jsonb := \$schema\$([\s\S]*?)\$schema\$::jsonb/u.exec(
      sql,
    )?.[1];
  assert.ok(literal, "the prompt migration carries its output schema");
  const schema = JSON.parse(literal) as {
    properties: {
      examples: { maxItems: number };
      lines: {
        items: { properties: { decisionRefs: { maxItems: number } } };
        maxItems: number;
      };
    };
  };
  const maximum = (key: string): number => {
    const setting = autonomousSourcingPolicySettings.find(
      (entry) => entry.key === key,
    );
    assert.equal(setting?.kind, "integer", key);
    return (setting as { maximum: number }).maximum;
  };
  assert.equal(
    schema.properties.lines.maxItems,
    15,
    "the schema holds the agent's lines of one run, which is only a share of the Role's list",
  );
  assert.equal(
    maximum("learning_lines_max"),
    50,
    "the lines setting caps the whole list, Members' lines and the agent's, so it is not the schema's cap",
  );
  assert.equal(
    maximum("learning_examples_max"),
    schema.properties.examples.maxItems,
  );
  assert.ok(
    sql.includes('"pattern": "^d[0-9]{1,3}$"') &&
      sql.includes('"pattern": "^l[0-9]{1,2}$"'),
    "a decision ref reaches d999 and a line ref l99",
  );
  assert.ok(
    maximum("learning_decisions_max") <= 999,
    "every decision the run sends has a ref the schema accepts",
  );
  assert.ok(
    maximum("learning_lines_max") <= 99,
    "every current line has a ref the schema accepts",
  );
  assert.equal(
    schema.properties.lines.items.properties.decisionRefs.maxItems,
    20,
    "the citations of a line are capped by the schema and are not a setting",
  );
});

test("the second migration refuses to narrow the examples limit below a stored value, under the set door's own lock", async () => {
  const sql = await remainingLimitsMigration();
  assert.ok(
    sql.includes("policy_row.learning_examples_max > 10") &&
      sql.includes("'learning_examples_max')::numeric > 10"),
    "it looks at every stored version and change before it narrows",
  );
  assert.equal(
    sql.includes("learning_lines_max > ") ||
      sql.includes("'learning_lines_max')::numeric >"),
    false,
    "and leaves the lines limit alone",
  );
  const lockKey = "hashtextextended('autonomous-sourcing-policy', 0)";
  const setDoor = functionBody(
    await changesMigration(),
    "set_autonomous_sourcing_policy",
  );
  assert.ok(setDoor.includes(lockKey), "the set door takes this key");
  const lock = sql.indexOf(
    lockKey.replace("hashtextextended", "pg_catalog.hashtextextended"),
  );
  assert.ok(lock > -1, "the migration takes the same key");
  assert.ok(
    lock < sql.indexOf("policy_row.learning_examples_max > 10"),
    "before it reads the stored values",
  );
});
