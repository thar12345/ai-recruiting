import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  talentIntelligencePolicyProblemCodes,
  talentIntelligencePolicyReasonMaximum,
  talentIntelligencePolicyRequestProblemCodes,
  talentIntelligencePolicySettings,
  talentIntelligenceSpendPurposes,
} from "@provena/domain";

/**
 * PRO-750. The talent intelligence settings, their defaults and the limits a Member may move them
 * between are written in the domain package, in the policy table's columns and checks, and as literals
 * in the migrations. The spend purposes are written in the domain package and in one database helper.
 * Nothing generates one from the other, so this test reads the migrations and fails when a column has
 * no entry, an entry has no column, a default or a limit differs, a limit lies outside the column's own
 * check, or the purposes differ. A column or purpose a later ticket adds fails here until it has an
 * entry in the domain, which is also what makes the save door refuse every change until it has a bound.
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

const foundationMigration = () =>
  migrationNamed("_talent_intelligence_foundation.sql");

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
  readonly defaultText: string;
  readonly name: string;
}

/**
 * The settings columns of the policy table, in order, and the checks written for the table, read from
 * the migration that creates it and from every later `alter table` that adds a defaulted column. A
 * column with a numeric default is a setting: the six columns that say which version a row is have none.
 */
async function policyTable(): Promise<{
  readonly checks: readonly string[];
  readonly columns: readonly PolicyColumn[];
}> {
  const columns: PolicyColumn[] = [];
  const checks: string[] = [];
  for (const { name, sql } of await migrations()) {
    if (name.endsWith("_talent_intelligence_foundation.sql")) {
      const start = sql.indexOf(
        "create table app.talent_intelligence_policy_versions (",
      );
      assert.notEqual(start, -1);
      const body = balanced(sql, sql.indexOf("(", start));
      for (const match of body.matchAll(
        /^ {2}([a-z_]+) (?:bigint|smallint|integer) not null default (\d+),?$/gmu,
      )) {
        columns.push({ defaultText: match[2]!, name: match[1]! });
      }
      for (const match of body.matchAll(/ check \(/gu)) {
        checks.push(balanced(body, match.index + match[0].length - 1));
      }
    }
    for (const statement of sql.matchAll(
      /alter table app\.talent_intelligence_policy_versions\n([\s\S]*?);\n/gu,
    )) {
      const text = statement[1]!;
      for (const match of text.matchAll(
        /add column ([a-z_]+) (?:bigint|smallint|integer) not null default\s+(\d+)/gu,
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

/** The least and greatest value a column's own checks allow, by column. */
function columnBounds(
  checks: readonly string[],
): ReadonlyMap<string, { minimum: number; maximum: number }> {
  const bounds = new Map<string, { minimum: number; maximum: number }>();
  for (const check of checks) {
    for (const match of check.matchAll(
      /\b([a-z_]+) between (\d+) and (\d+)\b/gu,
    )) {
      assert.equal(
        bounds.get(match[1]!),
        undefined,
        `${match[1]} has one bound`,
      );
      bounds.set(match[1]!, {
        maximum: Number(match[3]),
        minimum: Number(match[2]),
      });
    }
  }
  return bounds;
}

test("every policy column has a catalogue entry, and the catalogue has no other entry", async () => {
  const { columns } = await policyTable();
  assert.deepEqual(
    columns.map((column) => column.name),
    talentIntelligencePolicySettings.map((setting) => setting.key),
  );
});

test("every default is the column's own default", async () => {
  const { columns } = await policyTable();
  for (const setting of talentIntelligencePolicySettings) {
    const column = columns.find(({ name }) => name === setting.key);
    assert.ok(column, setting.key);
    assert.equal(Number(column.defaultText), setting.default, setting.key);
  }
});

test("the limits in force are the catalogue's, in the same order", async () => {
  const body = await latestFunctionBody("talent_intelligence_policy_limits");
  const rows = Array.from(
    body.matchAll(/\((\d+), '([a-z_]+)', 'integer', (\d+), (\d+)\)/gu),
    (match) => ({
      key: match[2]!,
      maximum: Number(match[4]),
      minimum: Number(match[3]),
      ordinal: Number(match[1]),
    }),
  );
  assert.deepEqual(
    rows,
    talentIntelligencePolicySettings.map((setting, index) => ({
      key: setting.key,
      maximum: setting.maximum,
      minimum: setting.minimum,
      ordinal: index + 1,
    })),
  );
});

test("every limit lies inside the column's own check", async () => {
  const { checks } = await policyTable();
  const bounds = columnBounds(checks);
  for (const setting of talentIntelligencePolicySettings) {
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
});

test("the database names problems with the domain's codes", async () => {
  const body = await latestFunctionBody(
    "talent_intelligence_policy_setting_problems",
  );
  const codes = new Set(
    Array.from(
      body.matchAll(/'([a-z_]+)'::text,\s*(?:null::numeric|limit_row)/gu),
      (match) => match[1]!,
    ),
  );
  assert.deepEqual(
    [...codes].sort(),
    [...talentIntelligencePolicyProblemCodes].sort(),
  );
});

test("the save door refuses a request with the domain's codes and its reason limit", async () => {
  const body = await latestFunctionBody("save_talent_intelligence_policy");
  const codes = Array.from(
    body.matchAll(/'code', '([a-z_]+_invalid)'/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(
    [...new Set(codes)].sort(),
    [...talentIntelligencePolicyRequestProblemCodes].sort(),
  );
  assert.ok(
    body.includes(
      `pg_catalog.char_length(p_reason) > ${talentIntelligencePolicyReasonMaximum}`,
    ),
  );
  assert.ok(
    (await foundationMigration()).includes(
      `pg_catalog.char_length(change_reason) <= ${talentIntelligencePolicyReasonMaximum}`,
    ),
    "the table holds the same limit",
  );
});

test("the purposes in force are the domain's, in the same order", async () => {
  const body = await latestFunctionBody(
    "talent_intelligence_spend_purpose_is_known",
  );
  const list = /p_purpose in \(([^)]*)\)/u.exec(body)?.[1];
  assert.ok(list, "the helper lists its purposes");
  const purposes = Array.from(list.matchAll(/'([a-z_]+)'/gu), (m) => m[1]!);
  assert.deepEqual(purposes, [...talentIntelligenceSpendPurposes]);
});
