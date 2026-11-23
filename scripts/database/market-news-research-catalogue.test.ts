import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  marketNewsResearchRequestedEnvelopeSchema,
  marketNewsResearchRequestedEventName,
  outboxEventRegistry,
} from "@provena/contracts";
import {
  marketNewsBeginOutcomes,
  marketNewsCandidateStatuses,
  marketNewsClaimOutcomes,
  marketNewsCompleteOutcomes,
  marketNewsDeadLetterOutcomes,
  marketNewsDedupeKey,
  marketNewsDetailStrengths,
  marketNewsEnqueueOutcomes,
  marketNewsEventDropReasons,
  marketNewsEvidenceKeys,
  marketNewsFailOutcomes,
  marketNewsFailResultCodes,
  marketNewsLeaderRoleOf,
  marketNewsLeaderRoles,
  marketNewsLookupBeginOutcomes,
  marketNewsLookupOutcomes,
  marketNewsLookupSettleOutcomes,
  marketNewsPublisherPattern,
  marketNewsRecordResults,
  marketNewsReleaseOutcomes,
  marketNewsResearchFailureResultCodes,
  marketNewsResultCodes,
  marketNewsRunEnqueueOutcomes,
  marketNewsSignalInsertOutcomes,
  marketNewsSignalKinds,
  marketNewsTaskDropReasons,
  marketNewsTaskScopes,
  marketNewsTaskStatuses,
  marketNewsUnchargedFailureCodes,
} from "@provena/domain";

/**
 * PRO-656. The market news vocabulary is written in the domain package and as literals in the
 * market news research migration. Nothing generates one from the other, so this test reads the
 * migration and fails when a literal differs from the domain value.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function newsMigration(): Promise<string> {
  const name = (await readdir(migrationsUrl))
    .filter((entry) => entry.endsWith("_market_news_research.sql"))
    .sort()
    .at(-1);
  assert.ok(name, "the market news research migration exists");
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

/** The quoted words of the first parenthesised list after an anchor. */
function wordsAfter(text: string, anchor: string): string[] {
  const at = text.indexOf(anchor);
  assert.notEqual(at, -1, `${anchor} is present`);
  const open = text.indexOf("(", at + anchor.length - 1);
  const list = text.slice(open + 1, text.indexOf(")", open));
  return Array.from(list.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!);
}

/** The quoted words of the first `array[...]` after an anchor. */
function wordsInArray(text: string, anchor: string): string[] {
  const at = text.indexOf(anchor);
  assert.notEqual(at, -1, `${anchor} is present`);
  const open = text.indexOf("[", at);
  const list = text.slice(open + 1, text.indexOf("]", open));
  return Array.from(list.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!);
}

/** The words of the `Closed outcomes: ...` sentence of a function's comment. */
function closedOutcomes(sql: string, name: string): string[] {
  const comment = sql.slice(
    sql.indexOf(`comment on function private.${name}(`),
  );
  const start = comment.indexOf("Closed outcomes: ") + 17;
  return comment
    .slice(start, comment.indexOf(".", start))
    .split(", ")
    .map((word) => word.replace(/ \(.*$/u, ""));
}

/** The outcomes a door answers: the first word of every `return query select 'x'::text`. */
function returnedWords(body: string): string[] {
  return Array.from(
    body.matchAll(/return query select\s+'([a-z_]+)'::text/gu),
    (match) => match[1]!,
  );
}

const sorted = (values: Iterable<string>) => [...values].sort();
const unique = (values: Iterable<string>) => sorted(new Set(values));

test("a task and a candidate are in exactly the domain's scopes and states", async () => {
  const sql = await newsMigration();
  const tasks = tableBody(sql, "market_news_tasks");
  assert.deepEqual(wordsAfter(tasks, "market_news_tasks_scope_check check ("), [
    ...marketNewsTaskScopes,
  ]);
  assert.deepEqual(
    wordsAfter(
      tasks,
      "market_news_tasks_status_check check (\n    status in (",
    ),
    [...marketNewsTaskStatuses],
  );
  const candidates = tableBody(sql, "market_news_company_candidates");
  assert.deepEqual(
    wordsAfter(
      candidates,
      "market_news_company_candidates_status_check check (\n    status in (",
    ),
    [...marketNewsCandidateStatuses],
  );
});

test("a task ends with exactly the domain's result codes", async () => {
  const sql = await newsMigration();
  const tasks = tableBody(sql, "market_news_tasks");
  const check = tasks.slice(tasks.indexOf("market_news_tasks_result_check"));
  const failed = wordsAfter(check, "when 'failed' then result_code in (");
  assert.deepEqual(sorted(failed), [
    ...sorted(["prompt_unavailable", ...marketNewsResearchFailureResultCodes]),
  ]);
  const named = new Set<string>([
    ...Array.from(check.matchAll(/result_code = '([a-z_]+)'/gu), (m) => m[1]!),
    ...failed,
  ]);
  // The one status that names a different word than its own is interrupted.
  assert.ok(named.has("research_interrupted"));
  assert.deepEqual(sorted(named), sorted(marketNewsResultCodes));
  for (const code of marketNewsResultCodes) {
    assert.ok(sql.includes(`'${code}'`), `${code} is written by the database`);
  }
  const end = functionBody(sql, "end_market_news_job");
  assert.ok(
    end.includes("when p_result_code = 'recorded' then 'succeeded'") &&
      end.includes(
        "when p_result_code = 'retries_exhausted' then 'dead_lettered'",
      ),
    "a job succeeds on recorded, dead-letters on retries exhausted and fails otherwise",
  );
});

test("recording takes exactly the domain's failure codes and charges nothing for exactly its uncharged ones", async () => {
  const sql = await newsMigration();
  const record = functionBody(sql, "record_market_news_research");
  assert.deepEqual(wordsAfter(record, "p_error_code not in ("), [
    ...marketNewsResearchFailureResultCodes,
  ]);
  assert.deepEqual(wordsAfter(record, "p_error_code in ("), [
    ...marketNewsUnchargedFailureCodes,
  ]);
  assert.deepEqual(
    sorted(marketNewsUnchargedFailureCodes),
    sorted(
      marketNewsResearchFailureResultCodes.filter(
        (code) =>
          code === "configuration_unavailable" ||
          code === "provider_authentication_failed" ||
          code === "provider_credits_exhausted" ||
          code === "provider_permission_denied",
      ),
    ),
  );
  const fail = functionBody(sql, "fail_market_news_research");
  assert.ok(
    marketNewsFailResultCodes.length === 1 &&
      fail.includes(`p_result_code <> '${marketNewsFailResultCodes[0]}'`),
    "the worker names only its one code when it sends no call",
  );
});

test("the adapter's own failure codes are the domain's", async () => {
  const source = await readFile(
    new URL(
      "../../packages/integrations/src/market-news/openai-market-news.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const named = unique(
    Array.from(
      source.matchAll(/"(market_news_[a-z_]+)"/gu),
      (m) => m[1]!,
    ).filter((word) => word !== "market_news_research_v1"),
  );
  assert.deepEqual(
    named,
    sorted(
      marketNewsResearchFailureResultCodes.filter((code) =>
        code.startsWith("market_news_"),
      ),
    ),
  );
});

test("every door answers exactly the domain's outcomes and comments the same list", async () => {
  const sql = await newsMigration();
  const doors: [string, readonly string[]][] = [
    ["enqueue_market_news_research", marketNewsEnqueueOutcomes],
    ["claim_market_news_research", marketNewsClaimOutcomes],
    ["begin_market_news_research", marketNewsBeginOutcomes],
    ["record_market_news_research", marketNewsRecordResults],
    ["begin_market_news_company_lookup", marketNewsLookupBeginOutcomes],
    ["settle_market_news_company_lookup", marketNewsLookupSettleOutcomes],
    ["release_market_news_research", marketNewsReleaseOutcomes],
    ["complete_market_news_research", marketNewsCompleteOutcomes],
    ["fail_market_news_research", marketNewsFailOutcomes],
    ["dead_letter_market_news_research", marketNewsDeadLetterOutcomes],
  ];
  for (const [name, outcomes] of doors) {
    const answered = unique(returnedWords(functionBody(sql, name)));
    // A door that answers through a nested helper names its words in a variable, so the
    // comment is the contract and the body must not answer a word outside it.
    for (const word of answered) {
      assert.ok(outcomes.includes(word), `${name} answers ${word}`);
    }
    assert.deepEqual(closedOutcomes(sql, name), [...outcomes], name);
  }
  assert.deepEqual(
    unique(returnedWords(functionBody(sql, "insert_market_news_signal"))),
    sorted(marketNewsSignalInsertOutcomes),
  );
});

test("the lookup outcomes the worker reports are the ones the settle door takes", async () => {
  const sql = await newsMigration();
  const settle = functionBody(sql, "settle_market_news_company_lookup");
  const named = new Set(
    Array.from(
      settle.matchAll(/p_outcome (?:in|=|not in) \(?'([a-z_]+)'/gu),
      (m) => m[1]!,
    ),
  );
  for (const word of named) {
    assert.ok(
      (marketNewsLookupOutcomes as readonly string[]).includes(word),
      `${word} is a lookup outcome`,
    );
  }
  for (const outcome of marketNewsLookupOutcomes) {
    assert.ok(settle.includes(`'${outcome}'`), `${outcome} is handled`);
  }
});

test("a task's drop counts are exactly the domain's reasons, and the day's run row keeps exactly its outcomes", async () => {
  const sql = await newsMigration();
  assert.deepEqual(
    wordsInArray(
      functionBody(sql, "market_news_drop_counts_are_valid"),
      "market_signal_json_keys_match(p_value, array[",
    ),
    [...marketNewsTaskDropReasons].sort(),
  );
  assert.deepEqual(
    [...marketNewsTaskDropReasons].sort(),
    sorted([...marketNewsEventDropReasons, "company_unconfirmed"]),
  );
  assert.deepEqual(wordsAfter(sql, "news_enqueue_outcome in ("), [
    ...marketNewsRunEnqueueOutcomes,
  ]);
});

test("the strength and the leader role the SQL maps a detail to are the domain's, pair for pair", async () => {
  const sql = await newsMigration();
  const strength = functionBody(sql, "market_news_detail_strength");
  const stored = Array.from(
    strength.matchAll(/when '([a-z_]+):([a-z_]+)' then '([a-z]+)'/gu),
    (m) => `${m[1]}:${m[2]}=${m[3]}`,
  );
  const expected = marketNewsSignalKinds.flatMap((kind) =>
    Object.entries(marketNewsDetailStrengths[kind]).map(
      ([detail, level]) => `${kind}:${detail}=${level}`,
    ),
  );
  assert.deepEqual(stored, expected);

  const role = functionBody(sql, "market_news_leader_role");
  const roles = Array.from(
    role.matchAll(/when '([a-z_]+)' then '([a-z_]+)'/gu),
    (m) => [m[1]!, m[2]!] as const,
  );
  assert.deepEqual(
    roles,
    marketNewsSignalKinds
      .flatMap((kind) => Object.keys(marketNewsDetailStrengths[kind]))
      .flatMap((detail) => {
        const named = marketNewsLeaderRoleOf(detail);
        return named === null ? [] : [[detail, named] as const];
      }),
  );
  assert.deepEqual(
    sorted(roles.map(([, named]) => named)),
    sorted(marketNewsLeaderRoles),
  );
});

test("the dedupe key and the evidence a stored news signal carries are the domain's", async () => {
  const sql = await newsMigration();
  const key = functionBody(sql, "market_news_dedupe_key");
  assert.ok(
    key.includes(
      "'news:' || p_kind || ':' || pg_catalog.to_char(p_occurred_on, 'YYYY-MM-DD')",
    ),
  );
  assert.equal(
    marketNewsDedupeKey("layoffs", "2026-11-13"),
    "news:layoffs:2026-11-13",
  );
  const record = functionBody(sql, "record_market_news_research");
  const settle = functionBody(sql, "settle_market_news_company_lookup");
  for (const body of [record, settle]) {
    const at = body.search(/'schemaVersion', 1,\s+'taskId'/u);
    assert.notEqual(at, -1, "the evidence object is built");
    const evidence = body.slice(
      at,
      body.indexOf("'publisher'", at) + "'publisher'".length,
    );
    assert.deepEqual(
      Array.from(
        evidence.matchAll(/^\s*'([A-Za-z]+)'(?:,|$)/gmu),
        (m) => m[1]!,
      ),
      [...marketNewsEvidenceKeys],
    );
  }
});

test("the event the daily door enqueues is the one the contract registers, with exactly its keys, in the bulk lane", async () => {
  const sql = await newsMigration();
  const named = Array.from(
    sql.matchAll(/'(provena\/market-news[^']*)'/gu),
    (m) => m[1]!,
  );
  assert.deepEqual(unique(named), [marketNewsResearchRequestedEventName]);
  const body = functionBody(sql, "enqueue_market_news_research");
  const payload = body.slice(
    body.indexOf("pg_catalog.jsonb_build_object(\n        'schemaVersion'"),
    body.indexOf("'recordId'"),
  );
  assert.deepEqual(
    unique([
      ...Array.from(payload.matchAll(/'([A-Za-z]+)',/gu), (m) => m[1]!),
      "recordId",
    ]),
    sorted(Object.keys(marketNewsResearchRequestedEnvelopeSchema.shape)),
  );
  assert.equal(
    outboxEventRegistry[marketNewsResearchRequestedEventName].lane,
    "bulk",
  );
  assert.ok(body.includes("'bulk'"), "and the job is in the same lane");
});

test("the job run of a news task is one job type and one subject everywhere", async () => {
  const sql = await newsMigration();
  const types = unique(
    Array.from(
      sql.matchAll(/'(research-market-news-v[0-9]+)'/gu),
      (m) => m[1]!,
    ),
  );
  assert.deepEqual(types, ["research-market-news-v1"]);
  assert.deepEqual(
    unique(Array.from(sql.matchAll(/'(market_news_task)'/gu), (m) => m[1]!)),
    ["market_news_task"],
  );
  const source = await readFile(
    new URL(
      "../../apps/workflows/src/inngest/research-market-news.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.ok(
    source.includes('id: "research-market-news-v1"'),
    "and the function that runs it has the job type as its id",
  );
});

test("the publisher pattern the payload check applies is the one grounding applies to a source's host", async () => {
  const sql = await newsMigration();
  const check = functionBody(sql, "market_news_payload_item_is_valid");
  const patterns = Array.from(
    check.matchAll(/\(p_item ->> 'publisher'\) !~ '([^']+)'/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(patterns, [marketNewsPublisherPattern.source]);
  assert.ok(
    check.includes(
      "pg_catalog.substring(p_item ->> 'sourceUrl', '^https://([^/:?#]+)')",
    ),
    "and the publisher must be the host the address names",
  );
  for (const host of ["news.example", "a-b.c.example", "8.8.8.8"]) {
    assert.ok(marketNewsPublisherPattern.test(host), host);
  }
  for (const host of [
    "news_desk.example",
    "news.example.",
    "[2001:db8::1]",
    "-news.example",
    "a".repeat(254),
  ]) {
    assert.ok(!marketNewsPublisherPattern.test(host), host);
  }
});
