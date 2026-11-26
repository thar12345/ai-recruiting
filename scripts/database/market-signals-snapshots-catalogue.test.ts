import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  marketCompanyRefreshRequestedEnvelopeSchema,
  marketCompanyRefreshRequestedEventName,
  outboxEventRegistry,
} from "@provena/contracts";
import {
  marketCompanyRefreshBeginOutcomes,
  marketCompanyRefreshClaimOutcomes,
  marketCompanyRefreshCompleteOutcomes,
  marketCompanyRefreshDeadLetterOutcomes,
  marketCompanyRefreshFailOutcomes,
  marketCompanyRefreshFailResultCodes,
  marketCompanyRefreshProviderRefusalCodes,
  marketCompanyRefreshResultCodes,
  marketCompanyRefreshSucceededResultCodes,
  marketCompanySnapshotErrorCodes,
  marketCompanySnapshotResults,
  marketCompanySnapshotStatuses,
  marketCompanyTrackingPassOutcomes,
  marketDataRefreshEnqueueOutcomes,
  marketHeadcountProviders,
} from "@provena/domain";
import { marketCompanyRefreshResultCodeOf } from "@provena/application";

/**
 * PRO-654. The market snapshot vocabulary is written in the domain package and as
 * literals in the market company snapshots migration. Nothing generates one from the
 * other, so this test reads the migration and fails when a literal differs from the
 * domain value.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function snapshotsMigration(): Promise<string> {
  const name = (await readdir(migrationsUrl))
    .filter((entry) => entry.endsWith("_market_company_snapshots.sql"))
    .sort()
    .at(-1);
  assert.ok(name, "the market company snapshots migration exists");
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

/** The words of the first `in ('a', 'b')` list after an anchor. */
function wordsAfter(text: string, anchor: string): string[] {
  const at = text.indexOf(anchor);
  assert.notEqual(at, -1, `${anchor} is present`);
  const open = text.indexOf("(", text.indexOf(" in ", at));
  const list = text.slice(open + 1, text.indexOf(")", open));
  return Array.from(list.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!);
}

/** The words of the `Closed outcomes: ...` sentence of a function's comment. */
function closedOutcomes(sql: string, signature: string): string[] {
  const comment = sql.slice(sql.indexOf(`comment on function ${signature}`));
  const start = comment.indexOf("Closed outcomes: ") + 17;
  return comment
    .slice(start, comment.indexOf(".", start))
    .split(", ")
    .map((word) => word.replace(/ \(.*$/u, ""));
}

/** The outcomes a door answers: every `return query select 'x'::text`. */
function returnedWords(body: string): string[] {
  return Array.from(
    body.matchAll(/return query select '([a-z_]+)'::text/gu),
    (match) => match[1]!,
  );
}

/** The codes a worker may record: the crash's code is the database's own. */
const providerErrorCodes = marketCompanySnapshotErrorCodes.filter(
  (code): code is Exclude<typeof code, "lookup_interrupted"> =>
    code !== "lookup_interrupted",
);

const sorted = (values: Iterable<string>) => [...values].sort();
const unique = (values: Iterable<string>) => sorted(new Set(values));

test("a snapshot is in exactly the domain's five states, from Exa, with exactly its error codes", async () => {
  const sql = await snapshotsMigration();
  const table = tableBody(sql, "market_company_snapshots");
  assert.deepEqual(wordsAfter(table, "market_company_snapshots_status_check"), [
    ...marketCompanySnapshotStatuses,
  ]);
  assert.deepEqual(
    wordsAfter(table, "market_company_snapshots_error_code_check"),
    [...marketCompanySnapshotErrorCodes],
  );
  assert.ok(table.includes("provider = 'exa'"), "and every snapshot is Exa's");
  assert.deepEqual(
    sorted(marketCompanySnapshotResults),
    sorted(
      marketCompanySnapshotStatuses.filter(
        (status) => status !== "dispatching",
      ),
    ),
    "a worker reports every status but dispatching",
  );
});

test("the day stops for exactly the provider answers the domain calls a refusal", async () => {
  const sql = await snapshotsMigration();
  assert.deepEqual(wordsAfter(sql, "market_refresh_runs_snapshot_stop_check"), [
    ...marketCompanyRefreshProviderRefusalCodes,
  ]);
  const complete = functionBody(sql, "complete_market_company_refresh");
  assert.deepEqual(
    wordsAfter(complete, "p_status = 'not_sent'\n    and p_error_code in"),
    [...marketCompanyRefreshProviderRefusalCodes],
    "and the record door stops it on exactly those",
  );
});

test("recording takes exactly the domain's statuses and codes and answers exactly its outcomes", async () => {
  const sql = await snapshotsMigration();
  const body = functionBody(sql, "complete_market_company_refresh");
  assert.deepEqual(wordsAfter(body, "or p_status not"), [
    ...marketCompanySnapshotResults,
  ]);
  assert.deepEqual(
    wordsAfter(
      body,
      "p_error_code = 'lookup_interrupted'\n      or p_error_code not",
    ),
    marketCompanySnapshotErrorCodes.filter(
      (code) => code !== "lookup_interrupted",
    ),
    "a caller gives every code but the crash's own",
  );
  assert.deepEqual(
    unique(returnedWords(body)),
    sorted(marketCompanyRefreshCompleteOutcomes),
  );
  assert.deepEqual(
    closedOutcomes(
      sql,
      "private.complete_market_company_refresh(\n  uuid, uuid, uuid, text, boolean, integer, bigint, text, date, bigint, boolean, text, boolean)",
    ),
    [...marketCompanyRefreshCompleteOutcomes],
  );
  assert.ok(
    functionBody(sql, "interrupt_market_company_refresh").includes(
      "error_code = 'lookup_interrupted'",
    ),
    "and only the interrupt helper writes the crash's code",
  );
});

test("every door answers exactly the domain's outcomes and comments the same list", async () => {
  const sql = await snapshotsMigration();
  const doors: [string, string, readonly string[]][] = [
    [
      "enqueue_market_data_refresh",
      "private.enqueue_market_data_refresh(integer, uuid)",
      marketDataRefreshEnqueueOutcomes,
    ],
    [
      "claim_market_company_refresh",
      "private.claim_market_company_refresh(uuid)",
      marketCompanyRefreshClaimOutcomes,
    ],
    [
      "begin_market_company_refresh",
      "private.begin_market_company_refresh(uuid, uuid)",
      marketCompanyRefreshBeginOutcomes,
    ],
    [
      "fail_market_company_refresh",
      "private.fail_market_company_refresh(uuid, uuid, text, boolean)",
      marketCompanyRefreshFailOutcomes,
    ],
    [
      "dead_letter_market_company_refresh",
      "private.dead_letter_market_company_refresh(uuid)",
      marketCompanyRefreshDeadLetterOutcomes,
    ],
  ];
  for (const [name, signature, outcomes] of doors) {
    assert.deepEqual(
      unique(returnedWords(functionBody(sql, name))),
      sorted(outcomes),
      name,
    );
    assert.deepEqual(closedOutcomes(sql, signature), [...outcomes], signature);
  }
});

test("a job ends with exactly the domain's result codes", async () => {
  const sql = await snapshotsMigration();
  const end = functionBody(sql, "end_market_company_refresh_job");
  assert.deepEqual(
    wordsAfter(end, "when p_result_code in"),
    [...marketCompanyRefreshSucceededResultCodes],
    "two answers succeed",
  );
  assert.ok(
    end.includes(
      "when p_result_code = 'retries_exhausted' then 'dead_lettered'",
    ),
    "and retries exhausted dead-letters",
  );
  const fail = functionBody(sql, "fail_market_company_refresh");
  assert.deepEqual(
    wordsAfter(fail, "p_result_code not in"),
    [...marketCompanyRefreshFailResultCodes],
    "the worker names only its own codes",
  );
  const written = new Set<string>([
    ...Array.from(
      sql.matchAll(
        /end_market_company_refresh_job\(\s*job_run_(?:record)?\.id,\s*'([a-z_]+)'/gu,
      ),
      (match) => match[1]!,
    ),
    ...marketCompanyRefreshSucceededResultCodes,
    ...marketCompanyRefreshFailResultCodes,
    ...marketCompanyRefreshProviderRefusalCodes,
    "uncertain",
    "provider_failed",
    "provider_unavailable",
    "provider_not_configured",
    "provider_rate_limited",
    "retries_exhausted",
  ]);
  assert.deepEqual(sorted(written), sorted(marketCompanyRefreshResultCodes));
  for (const code of marketCompanyRefreshResultCodes) {
    assert.ok(sql.includes(`'${code}'`), `${code} is written by the database`);
  }
});

test("the result code a snapshot implies is the one the worker names", async () => {
  const sql = await snapshotsMigration();
  const helper = functionBody(sql, "market_company_snapshot_result_code");
  const passed = wordsAfter(
    helper,
    "when p_status = 'not_sent' and p_error_code in",
  );
  // `provider_unavailable` is also what every other code reads as, so it is the default.
  const echoed = providerErrorCodes.filter(
    (code) =>
      code !== "provider_unavailable" &&
      marketCompanyRefreshResultCodeOf({
        errorCode: code,
        matched: null,
        status: "not_sent",
      }) === code,
  );
  assert.deepEqual(sorted(passed), sorted(echoed));
  for (const code of providerErrorCodes) {
    if (passed.includes(code)) continue;
    assert.equal(
      marketCompanyRefreshResultCodeOf({
        errorCode: code,
        matched: null,
        status: "not_sent",
      }),
      "provider_unavailable",
    );
  }
  for (const word of [
    "observed",
    "not_matched",
    "uncertain",
    "provider_failed",
  ]) {
    assert.ok(helper.includes(`then '${word}'`), word);
  }
  assert.equal(
    marketCompanyRefreshResultCodeOf({
      errorCode: null,
      matched: true,
      status: "observed",
    }),
    "observed",
  );
  assert.equal(
    marketCompanyRefreshResultCodeOf({
      errorCode: null,
      matched: false,
      status: "observed",
    }),
    "not_matched",
  );
});

test("the headcount points name exactly the domain's providers and one source each", async () => {
  const sql = await snapshotsMigration();
  const alter = sql.slice(
    sql.indexOf("alter table app.market_company_headcount_points"),
  );
  assert.deepEqual(
    wordsAfter(
      alter,
      "add constraint market_company_headcount_points_provider_check",
    ),
    [...marketHeadcountProviders],
  );
  assert.ok(
    functionBody(sql, "complete_market_company_refresh").includes(
      "snapshot_record.snapshot_on, p_headcount, settled_time",
    ) &&
      functionBody(sql, "complete_market_company_refresh").includes("'exa',"),
    "and the record door writes exa points from the snapshot",
  );
});

test("the event the daily door enqueues is the one the contract registers, with exactly its keys, in the bulk lane", async () => {
  const sql = await snapshotsMigration();
  const named = Array.from(
    sql.matchAll(/'(provena\/market-company[^']*)'/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(unique(named), [marketCompanyRefreshRequestedEventName]);
  const body = functionBody(sql, "enqueue_market_data_refresh");
  const payload = body.slice(
    body.indexOf("pg_catalog.jsonb_build_object(\n        'schemaVersion'"),
    body.indexOf("'recordId'"),
  );
  assert.deepEqual(
    unique([
      ...Array.from(payload.matchAll(/'([A-Za-z]+)',/gu), (match) => match[1]!),
      "recordId",
    ]),
    sorted(Object.keys(marketCompanyRefreshRequestedEnvelopeSchema.shape)),
  );
  assert.equal(
    outboxEventRegistry[marketCompanyRefreshRequestedEventName].lane,
    "bulk",
  );
  assert.ok(body.includes("'bulk'"), "and the job is in the same lane");
});

test("the job run of a company lookup is one job type, one subject and one lane everywhere", async () => {
  const sql = await snapshotsMigration();
  const types = unique(
    Array.from(
      sql.matchAll(/'(refresh-market-company-v[0-9]+)'/gu),
      (match) => match[1]!,
    ),
  );
  assert.deepEqual(types, ["refresh-market-company-v1"]);
  const subjects = unique(
    Array.from(sql.matchAll(/'(market_company)'/gu), (match) => match[1]!),
  );
  assert.deepEqual(subjects, ["market_company"]);
  const source = await readFile(
    new URL(
      "../../apps/workflows/src/inngest/refresh-market-company.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.ok(
    source.includes('id: "refresh-market-company-v1"'),
    "and the function that runs it has the job type as its id",
  );
});

test("the daily door passes through exactly the dormancy pass answers of the domain", async () => {
  const sql = await snapshotsMigration();
  const body = functionBody(sql, "enqueue_market_data_refresh");
  const answers = unique(
    Array.from(
      body.matchAll(/'(settled|already_settled)'/gu),
      (match) => match[1]!,
    ),
  );
  assert.ok(
    answers.every((answer) =>
      (marketCompanyTrackingPassOutcomes as readonly string[]).includes(answer),
    ),
  );
  assert.ok(body.includes("pass_outcome text := 'already_settled'"));
});
