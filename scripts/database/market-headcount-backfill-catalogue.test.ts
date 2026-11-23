import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { marketHeadcountBackfillRequestedEventName } from "@provena/contracts";
import {
  marketCompanyBackfillReasonCodes,
  marketCompanyIdentityReasonCodes,
  marketHeadcountAdmitOutcomes,
  marketHeadcountBackfillRequestKinds,
  marketHeadcountBackfillRequestStatuses,
  marketHeadcountBackfillStopReasons,
  marketHeadcountClaimOutcomes,
  marketHeadcountCompleteOutcomes,
  marketHeadcountDeadLetterOutcomes,
  marketHeadcountEndpoints,
  marketHeadcountFetchErrorCodes,
  marketHeadcountFetchResults,
  marketHeadcountFetchStatuses,
  marketHeadcountIdentityOutcomes,
  marketHeadcountPrepareOutcomes,
  marketHeadcountProviderErrorCodes,
  marketHeadcountProviders,
  marketHeadcountQueueOutcomes,
  marketHeadcountReleaseOutcomes,
  marketHeadcountSettleOutcomes,
  marketCompanyIdentityResults,
} from "@provena/domain";

/**
 * PRO-653. The headcount backfill vocabulary is written in the domain package and as
 * literals in the headcount backfill migration. Nothing generates one from the other, so
 * this test reads the migration and fails when a literal differs from the domain value.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function backfillMigration(): Promise<string> {
  const name = (await readdir(migrationsUrl))
    .filter((entry) => entry.endsWith("_market_headcount_backfill.sql"))
    .sort()
    .at(-1);
  assert.ok(name, "the market headcount backfill migration exists");
  return readFile(new URL(name, migrationsUrl), "utf8");
}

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
  return comment.slice(start, comment.indexOf(".", start)).split(", ");
}

/** The outcomes a door answers: every `return query select 'x'::text`. */
function returnedWords(body: string): string[] {
  return Array.from(
    body.matchAll(/return query select '([a-z_]+)'::text/gu),
    (match) => match[1]!,
  );
}

/** The two words of a `case ... then 'a' else 'b'` a door answers. */
function caseWords(body: string): string[] {
  return Array.from(
    body.matchAll(/then '([a-z_]+)' else '([a-z_]+)'/gu),
    (match) => [match[1]!, match[2]!],
  ).flat();
}

const sorted = (values: Iterable<string>) => [...values].sort();
const unique = (values: Iterable<string>) => sorted(new Set(values));

test("a request is bulk or automatic and passes through exactly the domain's six states", async () => {
  const sql = await backfillMigration();
  const table = tableBody(sql, "market_headcount_backfill_requests");
  assert.deepEqual(
    wordsAfter(table, "market_headcount_backfill_requests_kind_check"),
    [...marketHeadcountBackfillRequestKinds],
  );
  assert.deepEqual(
    wordsAfter(table, "market_headcount_backfill_requests_status_check"),
    [...marketHeadcountBackfillRequestStatuses],
  );
  const queue = functionBody(sql, "queue_market_headcount_backfill_runs");
  assert.ok(queue.includes("'automatic'"), "the daily door queues automatic");
  assert.ok(
    functionBody(sql, "prepare_market_headcount_backfill").includes("'bulk'"),
    "the operator door queues bulk",
  );
});

test("a request stops for exactly the domain's reasons", async () => {
  const sql = await backfillMigration();
  assert.deepEqual(
    wordsAfter(
      tableBody(sql, "market_headcount_backfill_requests"),
      "market_headcount_backfill_requests_stop_reason_check",
    ),
    [...marketHeadcountBackfillStopReasons],
  );
  assert.deepEqual(
    wordsAfter(
      functionBody(sql, "complete_market_headcount_backfill"),
      "or (p_stop_reason is not null and p_stop_reason not",
    ),
    marketHeadcountBackfillStopReasons.filter(
      (reason) => reason !== "workflow_retries_exhausted",
    ),
    "a caller may give every reason but the dead letter's own",
  );
  assert.ok(
    functionBody(sql, "dead_letter_market_headcount_backfill").includes(
      "'workflow_retries_exhausted'",
    ),
    "which only the dead letter door gives",
  );
});

test("a fetch is in exactly the domain's seven states and may carry exactly its codes", async () => {
  const sql = await backfillMigration();
  const table = tableBody(sql, "market_headcount_backfill_fetches");
  assert.deepEqual(
    wordsAfter(table, "market_headcount_backfill_fetches_status_check"),
    [...marketHeadcountFetchStatuses],
  );
  assert.deepEqual(
    wordsAfter(table, "market_headcount_backfill_fetches_error_code_check"),
    [...marketHeadcountFetchErrorCodes],
  );
  assert.deepEqual(
    [...marketHeadcountFetchErrorCodes],
    [...marketHeadcountProviderErrorCodes, "fetch_interrupted"],
  );
});

test("settling takes exactly the domain's provider codes and answers exactly its outcomes", async () => {
  const sql = await backfillMigration();
  const body = functionBody(sql, "settle_market_headcount_fetch");
  assert.deepEqual(
    wordsAfter(body, "p_error_code is null or p_error_code not"),
    [...marketHeadcountProviderErrorCodes],
  );
  assert.deepEqual(wordsAfter(body, "or p_outcome not"), [
    ...marketHeadcountFetchResults,
  ]);
  assert.ok(
    body.includes("return query select p_outcome,"),
    "and answers the way the fetch ended",
  );
  assert.deepEqual(
    unique([...returnedWords(body), ...marketHeadcountFetchResults]),
    sorted(marketHeadcountSettleOutcomes),
  );
  assert.deepEqual(
    closedOutcomes(
      sql,
      "private.settle_market_headcount_fetch(\n  uuid, uuid, uuid, text, text, bigint, jsonb, bigint)",
    ),
    [...marketHeadcountSettleOutcomes],
  );
});

test("a company is not found, uncertain or failed for exactly the domain's reasons", async () => {
  const sql = await backfillMigration();
  assert.deepEqual(
    wordsAfter(
      sql.slice(sql.indexOf("alter table app.market_companies")),
      "market_companies_backfill_reason_check",
    ),
    [...marketCompanyBackfillReasonCodes],
  );
  assert.deepEqual(
    [...marketCompanyBackfillReasonCodes],
    [
      ...marketCompanyIdentityReasonCodes,
      "fetch_interrupted",
      "fetch_ambiguous",
      ...marketHeadcountProviderErrorCodes,
    ],
  );
  const identity = functionBody(sql, "record_market_company_identity");
  assert.deepEqual(
    [...wordsAfter(identity, "p_reason_code not"), "crust_company_duplicate"],
    [...marketCompanyIdentityReasonCodes],
    "a caller gives the three reasons and the door finds the fourth itself",
  );
  assert.deepEqual(wordsAfter(identity, "p_outcome not"), [
    ...marketCompanyIdentityResults,
  ]);
  assert.ok(
    functionBody(sql, "interrupt_market_headcount_fetches").includes(
      "'fetch_interrupted'",
    ) &&
      functionBody(sql, "settle_market_headcount_fetch").includes(
        "'fetch_ambiguous'",
      ),
    "and the doors write the two reasons of a crash and of an unreadable answer",
  );
});

test("a point is from exactly the domain's providers", async () => {
  const sql = await backfillMigration();
  assert.deepEqual(
    Array.from(
      tableBody(sql, "market_company_headcount_points").matchAll(
        /provider = '([a-z_]+)'/gu,
      ),
      (match) => match[1]!,
    ),
    ["crust"],
    "the backfill's own table allowed one provider",
  );
  const snapshots = await snapshotsMigration();
  assert.deepEqual(
    wordsAfter(
      snapshots.slice(
        snapshots.indexOf("alter table app.market_company_headcount_points"),
      ),
      "add constraint market_company_headcount_points_provider_check",
    ),
    [...marketHeadcountProviders],
    "and the snapshots migration widened it to exactly the domain's providers",
  );
  assert.ok(
    functionBody(sql, "settle_market_headcount_fetch").includes("'crust',"),
    "and the settle door writes crust",
  );
});

test("a call is admitted for exactly the domain's two endpoints", async () => {
  const body = functionBody(
    await backfillMigration(),
    "admit_market_backfill_fetch",
  );
  assert.deepEqual(
    wordsAfter(body, "or p_endpoint is null or p_endpoint not"),
    [...marketHeadcountEndpoints],
  );
});

test("every door answers exactly the domain's outcomes", async () => {
  const sql = await backfillMigration();
  const prepare = functionBody(sql, "prepare_market_headcount_backfill");
  const refusals = Array.from(
    prepare.matchAll(/refusal := '([a-z_]+)'/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(
    unique([...returnedWords(prepare), ...refusals]),
    sorted(marketHeadcountPrepareOutcomes),
    "prepare",
  );
  assert.deepEqual(
    unique(returnedWords(functionBody(sql, "claim_market_headcount_backfill"))),
    sorted(marketHeadcountClaimOutcomes),
    "claim",
  );
  assert.deepEqual(
    unique(returnedWords(functionBody(sql, "admit_market_backfill_fetch"))),
    sorted(marketHeadcountAdmitOutcomes),
    "admit",
  );
  const identity = functionBody(sql, "record_market_company_identity");
  assert.deepEqual(
    unique([...returnedWords(identity), ...caseWords(identity)]),
    sorted(marketHeadcountIdentityOutcomes),
    "identity",
  );
  assert.deepEqual(
    unique(
      returnedWords(functionBody(sql, "release_market_headcount_backfill")),
    ),
    sorted(marketHeadcountReleaseOutcomes),
    "release",
  );
  const complete = functionBody(sql, "complete_market_headcount_backfill");
  assert.ok(
    complete.includes("return query select target_status;"),
    "complete answers the status the request took",
  );
  const target = complete.slice(
    complete.indexOf("target_status := case"),
    complete.indexOf("end;", complete.indexOf("target_status := case")),
  );
  assert.deepEqual(
    unique([
      ...returnedWords(complete),
      ...Array.from(
        target.matchAll(/(?:then|else) '([a-z_]+)'/gu),
        (match) => match[1]!,
      ),
    ]),
    sorted(marketHeadcountCompleteOutcomes),
    "complete",
  );
  assert.deepEqual(
    unique(
      returnedWords(functionBody(sql, "dead_letter_market_headcount_backfill")),
    ),
    sorted(marketHeadcountDeadLetterOutcomes),
    "dead letter",
  );
  assert.deepEqual(
    unique(
      caseWords(functionBody(sql, "queue_market_headcount_backfill_runs")),
    ),
    sorted(marketHeadcountQueueOutcomes),
    "queue",
  );
});

test("every door's comment names exactly the outcomes it answers", async () => {
  const sql = await backfillMigration();
  const comments: ReadonlyArray<readonly [string, readonly string[]]> = [
    [
      "private.prepare_market_headcount_backfill(\n  uuid, uuid, integer, integer, uuid, uuid, boolean)",
      marketHeadcountPrepareOutcomes,
    ],
    [
      "private.claim_market_headcount_backfill(uuid, uuid, uuid)",
      marketHeadcountClaimOutcomes,
    ],
    [
      "private.admit_market_backfill_fetch(uuid, uuid, uuid, text)",
      marketHeadcountAdmitOutcomes,
    ],
    [
      "private.record_market_company_identity(\n  uuid, uuid, uuid, text, text, text[], numeric, text)",
      marketHeadcountIdentityOutcomes,
    ],
    [
      "private.release_market_headcount_backfill(uuid, uuid)",
      marketHeadcountReleaseOutcomes,
    ],
    [
      "private.complete_market_headcount_backfill(uuid, uuid, text)",
      marketHeadcountCompleteOutcomes,
    ],
    [
      "private.dead_letter_market_headcount_backfill(uuid)",
      marketHeadcountDeadLetterOutcomes,
    ],
    [
      "private.queue_market_headcount_backfill_runs()",
      marketHeadcountQueueOutcomes,
    ],
  ];
  for (const [signature, outcomes] of comments) {
    assert.deepEqual(closedOutcomes(sql, signature), [...outcomes], signature);
  }
});

test("the event the doors enqueue is the one the contract registers", async () => {
  const sql = await backfillMigration();
  const named = Array.from(
    sql.matchAll(/'(provena\/market-headcount[^']*)'/gu),
    (match) => match[1]!,
  );
  assert.equal(named.length, 3, "the operator door and the daily door, twice");
  assert.deepEqual(unique(named), [marketHeadcountBackfillRequestedEventName]);
});

test("the job run of a backfill is one job type, one subject and one lane everywhere", async () => {
  const sql = await backfillMigration();
  const types = unique(
    Array.from(
      sql.matchAll(/'(backfill-market-headcount-v[0-9]+)'/gu),
      (match) => match[1]!,
    ),
  );
  assert.deepEqual(types, ["backfill-market-headcount-v1"]);
  const subjects = unique(
    Array.from(
      sql.matchAll(/'(market_headcount_backfill_request)'/gu),
      (match) => match[1]!,
    ),
  );
  assert.deepEqual(subjects, ["market_headcount_backfill_request"]);
});
