import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  marketCompanyBackfillStatuses,
  marketCompanyEntryReasons,
  marketCompanyTrackingPassOutcomes,
  marketCompanyTrackingStatuses,
  marketCompanyTrackOutcomes,
  marketRefreshReservationStatuses,
  marketRefreshReserveOutcomes,
  marketRefreshSettleOutcomes,
  marketRefreshSpendPurposes,
} from "@provena/domain";

/**
 * PRO-652. The market vocabulary is written in the domain package and as literals in the
 * market company tracking migration. Nothing generates one from the other, so this test
 * reads the migration and fails when a literal differs from the domain value.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function trackingMigration(): Promise<string> {
  const name = (await readdir(migrationsUrl))
    .filter((entry) => entry.endsWith("_market_company_tracking.sql"))
    .sort()
    .at(-1);
  assert.ok(name, "the market company tracking migration exists");
  return readFile(new URL(name, migrationsUrl), "utf8");
}

/**
 * The migration that widened the backfill status. The tracking migration's own check keeps the
 * four values it was created with, and this one replaces it, so the domain tuple is tied to the
 * replacement.
 */
async function headcountBackfillMigration(): Promise<string> {
  const name = (await readdir(migrationsUrl))
    .filter((entry) => entry.endsWith("_market_headcount_backfill.sql"))
    .sort()
    .at(-1);
  assert.ok(name, "the market headcount backfill migration exists");
  return readFile(new URL(name, migrationsUrl), "utf8");
}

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

const sorted = (values: Iterable<string>) => [...values].sort();
const unique = (values: Iterable<string>) => sorted(new Set(values));

/**
 * The migration that widened the entry reasons. The tracking migration's own check and function
 * keep the three values they were created with, and this one replaces both, so the domain tuple is
 * tied to the replacement.
 */
async function companyTrackingMigration(): Promise<string> {
  const name = (await readdir(migrationsUrl))
    .filter((entry) =>
      entry.endsWith("_talent_intelligence_company_tracking.sql"),
    )
    .sort()
    .at(-1);
  assert.ok(name, "the talent intelligence company tracking migration exists");
  return readFile(new URL(name, migrationsUrl), "utf8");
}

test("a market company was created with three entry reasons", async () => {
  const sql = await trackingMigration();
  const table = tableBody(sql, "market_companies");
  assert.deepEqual(wordsAfter(table, "market_companies_entry_reason_check"), [
    "role_target",
    "peer",
    "news_event",
  ]);
  assert.deepEqual(
    wordsAfter(
      functionBody(sql, "track_market_company"),
      "or p_entry_reason not",
    ),
    ["role_target", "peer", "news_event"],
  );
});

test("a market company enters for exactly the domain's four reasons", async () => {
  const sql = await companyTrackingMigration();
  assert.deepEqual(
    wordsAfter(sql, "add constraint market_companies_entry_reason_check"),
    [...marketCompanyEntryReasons],
  );
  assert.deepEqual(
    wordsAfter(
      functionBody(sql, "track_market_company"),
      "or p_entry_reason not",
    ),
    [...marketCompanyEntryReasons],
  );
  assert.deepEqual(
    [...marketCompanyEntryReasons],
    ["role_target", "peer", "news_event", "member"],
  );
});

test("a market company is tracked or dormant, and its backfill is one of five", async () => {
  const table = tableBody(await trackingMigration(), "market_companies");
  assert.deepEqual(
    wordsAfter(table, "market_companies_tracking_status_check"),
    [...marketCompanyTrackingStatuses],
  );
  assert.deepEqual(
    wordsAfter(
      await headcountBackfillMigration(),
      "add constraint market_companies_backfill_status_check",
    ),
    [...marketCompanyBackfillStatuses],
  );
  assert.deepEqual(
    wordsAfter(table, "market_companies_backfill_status_check"),
    ["pending", "completed", "not_found", "failed"],
    "the tracking migration created the check with four values",
  );
});

test("tracking a company answers exactly the domain's four outcomes", async () => {
  const sql = await trackingMigration();
  const body = functionBody(sql, "track_market_company");
  const answered = new Set(returnedWords(body));
  for (const match of body.matchAll(/then '([a-z_]+)' else '([a-z_]+)'/gu)) {
    answered.add(match[1]!);
    answered.add(match[2]!);
  }
  assert.deepEqual(sorted(answered), sorted(marketCompanyTrackOutcomes));
  assert.deepEqual(
    closedOutcomes(sql, "private.track_market_company(text, text, text, text)"),
    [...marketCompanyTrackOutcomes],
  );
});

test("the dormancy pass answers exactly the domain's two outcomes", async () => {
  const body = functionBody(
    await trackingMigration(),
    "settle_market_company_tracking",
  );
  assert.deepEqual(
    unique(
      Array.from(
        body.matchAll(/select '([a-z_]+)'::text/gu),
        (match) => match[1]!,
      ),
    ),
    sorted(marketCompanyTrackingPassOutcomes),
  );
});

test("a paid call is for exactly the domain's three purposes, priced once each", async () => {
  const sql = await trackingMigration();
  const purposes = [...marketRefreshSpendPurposes];
  assert.deepEqual(
    wordsAfter(
      tableBody(sql, "market_refresh_spend_reservations"),
      "market_refresh_spend_reservations_purpose_check",
    ),
    purposes,
  );
  assert.deepEqual(
    wordsAfter(
      functionBody(sql, "reserve_market_refresh_spend"),
      "or p_purpose not",
    ),
    purposes,
  );
  const priced = Array.from(
    functionBody(sql, "market_refresh_reserve_micro_usd").matchAll(
      /when '([a-z_]+)' then/gu,
    ),
    (match) => match[1]!,
  );
  assert.deepEqual(sorted(priced), sorted(purposes));
});

test("reserving answers exactly the domain's three outcomes", async () => {
  const sql = await trackingMigration();
  assert.deepEqual(
    unique(returnedWords(functionBody(sql, "reserve_market_refresh_spend"))),
    sorted(marketRefreshReserveOutcomes),
  );
  assert.deepEqual(
    closedOutcomes(
      sql,
      "private.reserve_market_refresh_spend(text, text, uuid)",
    ),
    [...marketRefreshReserveOutcomes],
  );
});

test("a reservation is reserved, settled or never sent", async () => {
  assert.deepEqual(
    wordsAfter(
      tableBody(await trackingMigration(), "market_refresh_spend_reservations"),
      "market_refresh_spend_reservations_status_check",
    ),
    [...marketRefreshReservationStatuses],
  );
});

test("settling answers exactly the domain's five outcomes", async () => {
  const sql = await trackingMigration();
  const body = functionBody(sql, "settle_market_refresh_spend");
  const answered = new Set(returnedWords(body));
  assert.deepEqual(
    wordsAfter(body, "or p_outcome not"),
    ["settled", "not_sent"],
    "the door takes the two ways a call ends",
  );
  assert.ok(
    body.includes("return query select p_outcome;"),
    "and answers the way the call ended",
  );
  for (const word of wordsAfter(body, "or p_outcome not")) {
    answered.add(word);
  }
  assert.deepEqual(sorted(answered), sorted(marketRefreshSettleOutcomes));
  assert.deepEqual(
    closedOutcomes(
      sql,
      "private.settle_market_refresh_spend(uuid, text, bigint, boolean)",
    ),
    [...marketRefreshSettleOutcomes],
  );
});
