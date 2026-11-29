import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { marketSignalRecomputeMaximumPageSize } from "@provena/application";
import {
  defaultMarketSignalRules,
  defaultMarketSignalRulesDocument,
  marketSignalApplyOutcomes,
  marketSignalChangeKinds,
  marketSignalChangeReasons,
  marketSignalDataRuleKinds,
  marketSignalDerivationSchemaVersion,
  marketSignalFadeMonthsRange,
  marketSignalFunctionKinds,
  marketSignalGainReasons,
  marketSignalKinds,
  marketSignalLossReasons,
  marketSignalOrigins,
  marketSignalReadOutcomes,
  marketSignalRoundTokenCountRange,
  marketSignalRoundTokenPattern,
  marketSignalRuleRanges,
  marketSignalRuleStates,
  marketSignalRulesVersion,
  marketSignalRuleVersionPattern,
  marketSignalRulesDocumentKinds,
  marketSignalStrengths,
  marketSignalTalentIntelligenceFadeKinds,
  marketSignalUnknownGraceDaysRange,
  marketSignalWeightRange,
  parseMarketSignalRules,
  parseMarketSignalRulesDocument,
  talentIntelligencePolicyDefaults,
  talentIntelligencePolicySettings,
} from "@provena/domain";

/**
 * PRO-655. The market signal vocabulary, the rule ranges and the default rules are written
 * in the domain package and as literals in the market signals migration. Nothing generates
 * one from the other, so this test reads the migration and fails when a literal differs
 * from the domain value. PRO-756 widened the kind list and added the function column in a
 * later migration, so the checks it changed are read from the newest migration that states
 * them; the stored rules document keeps the ten fades and the validator of the original.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function signalsMigration(): Promise<string> {
  const name = (await readdir(migrationsUrl))
    .filter((entry) => entry.endsWith("_market_signals.sql"))
    .sort()
    .at(-1);
  assert.ok(name, "the market signals migration exists");
  return readFile(new URL(name, migrationsUrl), "utf8");
}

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

/** The expression of a named check constraint in the newest migration that states it. */
async function latestCheck(name: string): Promise<string> {
  const pattern = new RegExp(`constraint ${name} check \\(`, "u");
  const stating = (await migrations()).filter(({ sql }) => pattern.test(sql));
  assert.ok(stating.length > 0, `${name} is stated`);
  const sql = stating.at(-1)!.sql;
  const match = pattern.exec(sql)!;
  return balanced(sql, match.index + match[0].length - 1);
}

/** The body of the newest definition of one function, which is the one in force. */
async function latestFunctionBody(name: string): Promise<string> {
  const pattern = new RegExp(
    `create (?:or replace )?function private\\.${name}\\(`,
    "u",
  );
  const defining = (await migrations()).filter(({ sql }) => pattern.test(sql));
  assert.ok(defining.length > 0, `${name} is created`);
  const sql = defining.at(-1)!.sql;
  const start = sql.search(pattern);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

/** The body of one function the migration creates, up to its closing `$function$`. */
function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`create function private.${name}(`);
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

/** The text of one `create table`, up to the `);` that closes it. */
function tableBody(sql: string, name: string): string {
  const start = sql.indexOf(`create table app.${name} (`);
  assert.notEqual(start, -1, `${name} is created`);
  return sql.slice(start, sql.indexOf("\n);", start));
}

/** The words of the first parenthesised list after an anchor and a keyword. */
function wordsAfter(text: string, anchor: string, keyword = " in "): string[] {
  const at = text.indexOf(anchor);
  assert.notEqual(at, -1, `${anchor} is present`);
  const open = text.indexOf("(", text.indexOf(keyword, at));
  const list = text.slice(open + 1, text.indexOf(")", open));
  return Array.from(list.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!);
}

const sorted = (values: Iterable<string>) => [...values].sort();
const unique = (values: Iterable<string>) => sorted(new Set(values));

test("a signal is one of the domain's twelve kinds, from exactly its two origins and three strengths", async () => {
  const kinds = await latestCheck("market_signals_kind_check");
  assert.deepEqual(
    Array.from(kinds.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!),
    [...marketSignalKinds],
  );
  const table = tableBody(await signalsMigration(), "market_signals");
  assert.deepEqual(wordsAfter(table, "market_signals_origin_check"), [
    ...marketSignalOrigins,
  ]);
  assert.deepEqual(wordsAfter(table, "market_signals_strength_check"), [
    ...marketSignalStrengths,
  ]);
});

test("only the three data rule kinds are data rules, in the table and in the apply door", async () => {
  const sql = await signalsMigration();
  assert.deepEqual(
    wordsAfter(
      tableBody(sql, "market_signals"),
      "market_signals_origin_kind_check",
    ),
    [...marketSignalDataRuleKinds],
  );
  const declared = /data_kinds constant text\[\] := array\[([^\]]*)\]/u.exec(
    functionBody(sql, "apply_market_company_signals"),
  );
  assert.deepEqual(
    Array.from(declared![1]!.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!),
    [...marketSignalDataRuleKinds],
  );
  assert.deepEqual(
    wordsAfter(
      functionBody(sql, "market_signal_rules_are_valid"),
      "if kind_name in",
    ),
    [...marketSignalDataRuleKinds],
    "and the validator allows no fade on exactly those",
  );
  for (const kind of marketSignalDataRuleKinds) {
    assert.ok(marketSignalKinds.includes(kind));
  }
});

test("the change log holds exactly the domain's changes and reasons, each reason on its own side", async () => {
  const table = tableBody(await signalsMigration(), "market_signal_changes");
  assert.deepEqual(wordsAfter(table, "market_signal_changes_change_check"), [
    ...marketSignalChangeKinds,
  ]);
  const reasons = table.slice(
    table.indexOf("market_signal_changes_reason_check"),
  );
  assert.deepEqual(wordsAfter(reasons, "when 'gained' then reason"), [
    ...marketSignalGainReasons,
  ]);
  assert.deepEqual(wordsAfter(reasons, "else reason"), [
    ...marketSignalLossReasons,
  ]);
  assert.deepEqual(
    sorted([...marketSignalGainReasons, ...marketSignalLossReasons]),
    sorted(marketSignalChangeReasons),
    "and the two sides are every reason",
  );
});

test("the apply door writes every reason, and no other", async () => {
  const body = functionBody(
    await signalsMigration(),
    "apply_market_company_signals",
  );
  const written = [
    ...Array.from(
      body.matchAll(/change_reason := case[\s\S]*?end;/gu),
      (match) =>
        Array.from(match[0].matchAll(/'([a-z_]+)'/gu), (word) => word[1]!),
    ).flat(),
    ...Array.from(
      body.matchAll(/'endReason', '([a-z_]+)'/gu),
      (match) => match[1]!,
    ),
    ...Array.from(
      body.matchAll(/'endReason', case when [^']*'([a-z_]+)'/gu),
      (match) => match[1]!,
    ),
    ...Array.from(
      body.matchAll(/open_row\.id::pg_catalog\.text, '([a-z_]+)'/gu),
      (match) => match[1]!,
    ),
  ].filter((word) => marketSignalChangeReasons.includes(word as never));
  assert.deepEqual(unique(written), sorted(marketSignalChangeReasons));
});

test("the doors answer exactly the domain's outcomes", async () => {
  const sql = await signalsMigration();
  const apply = functionBody(sql, "apply_market_company_signals");
  const applyOutcomes = Array.from(
    apply.matchAll(/return query select '([a-z_]+)'::text/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(unique(applyOutcomes), sorted(marketSignalApplyOutcomes));
  const read = functionBody(sql, "read_market_signal_inputs");
  const readOutcomes = Array.from(
    read.matchAll(/(?:return query\s+)?select '([a-z_]+)'::text/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(unique(readOutcomes), sorted(marketSignalReadOutcomes));
  for (const [signature, outcomes] of [
    ["private.apply_market_company_signals(", marketSignalApplyOutcomes],
    ["private.read_market_signal_inputs(", marketSignalReadOutcomes],
  ] as const) {
    const comment = sql.slice(sql.indexOf(`comment on function ${signature}`));
    const start = comment.indexOf("Closed outcomes: ") + 17;
    assert.deepEqual(
      comment.slice(start, comment.indexOf(".", start)).split(", "),
      [...outcomes],
    );
  }
});

test("a derivation is judged against the domain's rule states, version and schema", async () => {
  const sql = await signalsMigration();
  const apply = functionBody(sql, "apply_market_company_signals");
  assert.deepEqual(wordsAfter(apply, "rule_state not in"), [
    ...marketSignalRuleStates,
  ]);
  assert.ok(
    apply.includes(
      `private.market_signal_json_integer_in(p_derivation -> 'schemaVersion', ${marketSignalDerivationSchemaVersion}, ${marketSignalDerivationSchemaVersion})`,
    ),
  );
  assert.equal(
    marketSignalRulesVersion.match(marketSignalRuleVersionPattern)?.[0],
    marketSignalRulesVersion,
  );
  const pattern = marketSignalRuleVersionPattern.source.replaceAll("\\", "");
  assert.equal(pattern, "^market-signal-rules-v[0-9]+$");
  for (const where of [
    tableBody(sql, "market_signals"),
    tableBody(sql, "market_signal_changes"),
    apply,
  ]) {
    assert.ok(where.includes(`'${pattern}'`), "each names the same pattern");
  }
  assert.ok(sql.includes(`openness_rule_version ~ '${pattern}'`));
  assert.ok(
    functionBody(sql, "market_signal_rules_are_valid").includes(
      `'${marketSignalRoundTokenPattern.source}'`,
    ),
    "and the validator takes the domain's round token",
  );
});

test("the migration's default rules are the domain's default rules document", async () => {
  const sql = await signalsMigration();
  const at = sql.indexOf(
    "add column market_signal_rules_json jsonb not null default",
  );
  assert.notEqual(at, -1);
  const start = sql.indexOf("'{", at);
  const end = sql.indexOf("}'::jsonb", start) + 1;
  const literal = JSON.parse(sql.slice(start + 1, end)) as unknown;
  assert.deepEqual(
    literal,
    JSON.parse(JSON.stringify(defaultMarketSignalRulesDocument)),
  );
  assert.deepEqual(
    parseMarketSignalRulesDocument(literal),
    defaultMarketSignalRulesDocument,
  );
  assert.equal(
    parseMarketSignalRules(literal),
    null,
    "and the stored document is not the rules in force",
  );
  assert.ok(
    sql.includes(
      "private.market_signal_rules_are_valid(market_signal_rules_json)",
    ),
  );
});

test("the validator's ranges are the domain's ranges", async () => {
  const sql = await signalsMigration();
  const body = functionBody(sql, "market_signal_rule_ranges");
  const tuples = Array.from(
    body.matchAll(/\('([A-Za-z]+)', '([A-Za-z]+)', (\d+), (\d+)\)/gu),
    (match) => [match[1]!, match[2]!, Number(match[3]), Number(match[4])],
  );
  const domain = Object.entries(marketSignalRuleRanges).flatMap(
    ([group, keys]) =>
      Object.entries(keys).map(([key, range]) => [
        group,
        key,
        range[0],
        range[1],
      ]),
  );
  assert.deepEqual(
    tuples.sort((a, b) => `${a[0]}${a[1]}`.localeCompare(`${b[0]}${b[1]}`)),
    domain.sort((a, b) => `${a[0]}${a[1]}`.localeCompare(`${b[0]}${b[1]}`)),
  );
  const validator = functionBody(sql, "market_signal_rules_are_valid");
  const [fadeMin, fadeMax] = marketSignalFadeMonthsRange;
  const [weightMin, weightMax] = marketSignalWeightRange;
  const [graceMin, graceMax] = marketSignalUnknownGraceDaysRange;
  const [tokenMin, tokenMax] = marketSignalRoundTokenCountRange;
  assert.ok(
    validator.includes(
      `integer_in(group_value -> kind_name, ${fadeMin}, ${fadeMax})`,
    ),
  );
  for (const strength of marketSignalStrengths) {
    assert.ok(
      validator.includes(
        `integer_in(group_value -> '${strength}', ${weightMin}, ${weightMax})`,
      ),
    );
  }
  assert.ok(
    validator.includes(
      `integer_in(p_rules -> 'unknownGraceDays', ${graceMin}, ${graceMax})`,
    ),
  );
  assert.ok(
    validator.includes(`token_total not between ${tokenMin} and ${tokenMax}`),
  );
});

test("the validator names exactly the stored document's kinds in its fade table", async () => {
  const validator = functionBody(
    await signalsMigration(),
    "market_signal_rules_are_valid",
  );
  const lists = Array.from(
    validator.matchAll(/'layoffs'[^;]*?'strategy_change'/gu),
    (match) =>
      Array.from(match[0].matchAll(/'([a-z_]+)'/gu), (word) => word[1]!),
  );
  assert.equal(lists.length >= 2, true);
  for (const list of lists) {
    assert.deepEqual(sorted(list), sorted(marketSignalRulesDocumentKinds));
  }
});

test("the rules in force merge exactly the two talent intelligence fades, each from its policy column", async () => {
  const body = await latestFunctionBody("market_signal_rules_in_force");
  const merged = Array.from(
    body.matchAll(/'([a-z_]+)', talent_policy\.(market_[a-z_]+_fade_months)/gu),
    (match) => [match[1]!, match[2]!] as const,
  );
  assert.deepEqual(
    merged.map(([kind]) => kind),
    [...marketSignalTalentIntelligenceFadeKinds],
  );
  for (const [kind, column] of merged) {
    const setting = talentIntelligencePolicySettings.find(
      (entry) => entry.key === column,
    );
    assert.ok(setting, `${column} is a talent intelligence setting`);
    assert.equal(
      setting.default,
      defaultMarketSignalRules.fadeMonths[
        kind as (typeof marketSignalTalentIntelligenceFadeKinds)[number]
      ],
      `${kind} defaults to its setting's default`,
    );
    assert.equal(
      talentIntelligencePolicyDefaults[column],
      setting.default,
      column,
    );
    assert.deepEqual(
      [setting.minimum, setting.maximum],
      [...marketSignalFadeMonthsRange],
      `${column} has the fade range`,
    );
  }
  assert.deepEqual(
    sorted([
      ...marketSignalRulesDocumentKinds,
      ...marketSignalTalentIntelligenceFadeKinds,
    ]),
    sorted(marketSignalKinds),
    "and together with the document's kinds they are every kind",
  );
});

test("only the domain's function kinds may carry a function, and never the other", async () => {
  const check = await latestCheck("market_signals_function_check");
  const kinds = /kind in \(([^)]*)\)/u.exec(check)?.[1];
  assert.ok(kinds, "the check lists its kinds");
  assert.deepEqual(
    Array.from(kinds.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!),
    [...marketSignalFunctionKinds],
  );
  assert.ok(check.includes("function_key <> 'other'"));
  assert.ok(
    check.includes("private.talent_role_function_is_known(function_key)"),
  );
  for (const kind of marketSignalFunctionKinds) {
    assert.ok((marketSignalKinds as readonly string[]).includes(kind));
  }
});

test("the read door's windows cover what the domain's rules can ask for", async () => {
  const body = functionBody(
    await signalsMigration(),
    "read_market_signal_inputs",
  );
  const months = (windowOf: string) =>
    Number(
      new RegExp(
        `${windowOf}[\\s\\S]*?make_interval\\(months => (\\d+)\\)`,
        "u",
      ).exec(body)?.[1],
    );
  const points = months("point_row\\.observed_on");
  const signals = months("signal_row\\.occurred_on");
  const longestLookBack = Math.max(
    marketSignalRuleRanges.headcountShrinking.longMonths[1],
    marketSignalRuleRanges.stalledFunding.maximumMonths[1],
    marketSignalRuleRanges.vestingCohort.surgeStartMonthsAgo[1],
  );
  assert.equal(points, 62);
  assert.ok(
    points > longestLookBack,
    "the points reach back past the longest anchor, with room for its tolerance",
  );
  assert.equal(signals, 121);
  assert.ok(
    signals > marketSignalFadeMonthsRange[1],
    "and the signals past the longest fade",
  );
  assert.ok(
    body.includes(
      `p_limit not between 1 and ${marketSignalRecomputeMaximumPageSize}`,
    ),
  );
});

test("a page of the read door is the domain's page size", async () => {
  assert.equal(marketSignalRecomputeMaximumPageSize, 50);
});
