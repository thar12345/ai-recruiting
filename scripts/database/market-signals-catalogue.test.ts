import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { marketSignalRecomputeMaximumPageSize } from "@provena/application";
import {
  defaultMarketSignalRules,
  marketSignalApplyOutcomes,
  marketSignalChangeKinds,
  marketSignalChangeReasons,
  marketSignalDataRuleKinds,
  marketSignalDerivationSchemaVersion,
  marketSignalFadeMonthsRange,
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
  marketSignalStrengths,
  marketSignalUnknownGraceDaysRange,
  marketSignalWeightRange,
  parseMarketSignalRules,
} from "@provena/domain";

/**
 * PRO-655. The market signal vocabulary, the rule ranges and the default rules are written
 * in the domain package and as literals in the market signals migration. Nothing generates
 * one from the other, so this test reads the migration and fails when a literal differs
 * from the domain value.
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

test("a signal is one of the domain's ten kinds, from exactly its two origins and three strengths", async () => {
  const table = tableBody(await signalsMigration(), "market_signals");
  assert.deepEqual(wordsAfter(table, "market_signals_kind_check"), [
    ...marketSignalKinds,
  ]);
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

test("the migration's default rules are the domain's default rules", async () => {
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
    JSON.parse(JSON.stringify(defaultMarketSignalRules)),
  );
  assert.deepEqual(parseMarketSignalRules(literal), defaultMarketSignalRules);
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

test("the validator names exactly the domain's kinds in its fade table", async () => {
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
    assert.deepEqual(sorted(list), sorted(marketSignalKinds));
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
