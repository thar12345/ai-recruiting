import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  marketCompanyEnrichmentAmountMaximum,
  marketCompanyEnrichmentBeginOutcomes,
  marketCompanyEnrichmentClaimLimitMaximum,
  marketCompanyEnrichmentClaimOutcomes,
  marketCompanyEnrichmentCountMaximum,
  marketCompanyEnrichmentExcludedMaximum,
  marketCompanyEnrichmentFetchResults,
  marketCompanyEnrichmentIdentityOutcomes,
  marketCompanyEnrichmentIdentityResults,
  marketCompanyEnrichmentIdentityStates,
  marketCompanyEnrichmentInterruptAfterMinutes,
  marketCompanyEnrichmentInvestorLengthMaximum,
  marketCompanyEnrichmentInvestorMaximum,
  marketCompanyEnrichmentLabelLengthMaximum,
  marketCompanyEnrichmentLabelMaximum,
  marketCompanyEnrichmentMonthMaximum,
  marketCompanyEnrichmentReadOutcomes,
  marketCompanyEnrichmentRecordOutcomes,
  marketCompanyEnrichmentResultCodes,
  marketCompanyEnrichmentRoundMaximum,
  marketCompanyEnrichmentSeriesStatuses,
  marketCompanyEnrichmentStages,
  marketCompanyEnrichmentStatuses,
  marketCompanyEnrichmentWorkBands,
  marketHeadcountProviderErrorCodes,
  talentFunctionKeys,
} from "@provena/domain";

/**
 * PRO-754. The company enrichment vocabulary is written in the domain package and as literals in the
 * talent intelligence company enrichment migration: the stages, statuses, result codes and series
 * statuses of the ledger, the bands a claim works in, the states of a Crustdata id, the bounds of a
 * stored answer and what every door answers. Nothing generates one from the other, so this test reads
 * the migration and fails when a literal differs from the domain value.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function enrichmentMigration(): Promise<string> {
  const name = (await readdir(migrationsUrl))
    .filter((entry) =>
      entry.endsWith("_talent_intelligence_company_enrichment.sql"),
    )
    .sort()
    .at(-1);
  assert.ok(name, "the company enrichment migration exists");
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

/**
 * The outcomes a door answers: every `return query select 'x'::text` and each word a `return query select
 * case ... end` chooses between.
 */
function returnedWords(body: string): string[] {
  const direct = Array.from(
    body.matchAll(/return query select '([a-z_]+)'::text/gu),
    (match) => match[1]!,
  );
  const chosen = Array.from(
    body.matchAll(/return query select\s+case[\s\S]*?\bend\b/gu),
    (match) => match[0],
  ).flatMap((expression) =>
    Array.from(
      expression.matchAll(/(?:then|else) '([a-z_]+)'/gu),
      (word) => word[1]!,
    ),
  );
  return [...direct, ...chosen];
}

const sorted = (values: Iterable<string>) => [...values].sort();
const unique = (values: Iterable<string>) => sorted(new Set(values));

test("the ledger's stages, statuses, result codes and series statuses are the domain's", async () => {
  const fetches = tableBody(
    await enrichmentMigration(),
    "market_company_enrichment_fetches",
  );
  assert.deepEqual(
    wordsAfter(fetches, "market_company_enrichment_fetches_stage_check"),
    [...marketCompanyEnrichmentStages],
  );
  assert.deepEqual(
    wordsAfter(fetches, "market_company_enrichment_fetches_status_check"),
    [...marketCompanyEnrichmentStatuses],
  );
  assert.deepEqual(
    wordsAfter(fetches, "market_company_enrichment_fetches_result_check"),
    [...marketCompanyEnrichmentResultCodes],
  );
  for (const anchor of [
    "market_company_enrichment_fetches_funding_status_check",
    "market_company_enrichment_fetches_function_status_check",
    "market_company_enrichment_fetches_jobs_status_check",
  ]) {
    assert.deepEqual(wordsAfter(fetches, anchor), [
      ...marketCompanyEnrichmentSeriesStatuses,
    ]);
  }
});

test("every provider error code is a result code, and the record door takes exactly those", async () => {
  const sql = await enrichmentMigration();
  const record = functionBody(sql, "record_market_company_enrichment");
  assert.deepEqual(
    wordsAfter(record, "p_error_code is null or p_error_code not in ("),
    [...marketHeadcountProviderErrorCodes],
  );
  assert.deepEqual(
    wordsAfter(record, "p_error_code is not null and p_error_code not in ("),
    [...marketHeadcountProviderErrorCodes],
  );
  for (const code of marketHeadcountProviderErrorCodes) {
    assert.ok(marketCompanyEnrichmentResultCodes.includes(code), code);
  }
});

test("a fetch is reported with the domain's results, an identity with its own", async () => {
  const sql = await enrichmentMigration();
  assert.deepEqual(
    wordsAfter(
      functionBody(sql, "record_market_company_enrichment"),
      "or p_outcome not in ('completed'",
    ),
    [...marketCompanyEnrichmentFetchResults],
  );
  assert.deepEqual(
    wordsAfter(
      functionBody(sql, "record_market_company_enrichment_identity"),
      "or p_outcome is null or p_outcome not in ('resolved'",
    ),
    [...marketCompanyEnrichmentIdentityResults],
  );
});

test("each door answers exactly the domain's outcomes, and says so in its comment", async () => {
  const sql = await enrichmentMigration();
  const doors = [
    [
      "claim_market_company_enrichments",
      "claim_market_company_enrichments(integer, uuid[])",
      marketCompanyEnrichmentClaimOutcomes,
    ],
    [
      "begin_market_company_enrichment",
      "begin_market_company_enrichment(uuid, text, text)",
      marketCompanyEnrichmentBeginOutcomes,
    ],
    [
      "record_market_company_enrichment_identity",
      "record_market_company_enrichment_identity(uuid, text, text, numeric, text[], text)",
      marketCompanyEnrichmentIdentityOutcomes,
    ],
    [
      "record_market_company_enrichment",
      "record_market_company_enrichment(uuid, text, text, bigint, bigint, jsonb)",
      marketCompanyEnrichmentRecordOutcomes,
    ],
    [
      "read_market_company_enrichment",
      "read_market_company_enrichment(uuid)",
      marketCompanyEnrichmentReadOutcomes,
    ],
  ] as const;
  for (const [name, signature, outcomes] of doors) {
    const body = functionBody(sql, name);
    assert.deepEqual(
      unique(returnedWords(body)),
      sorted(outcomes),
      `${name} answers its outcomes`,
    );
    assert.deepEqual(
      closedOutcomes(sql, `private.${signature}`),
      [...outcomes],
      `${name} names its outcomes`,
    );
  }
});

test("the claim works in the domain's bands and names a Crustdata id's states as the domain does", async () => {
  const sql = await enrichmentMigration();
  const claim = functionBody(sql, "claim_market_company_enrichments");
  const bandCase = /'band', case next_row\.band_rank([\s\S]*?)\bend\b/u.exec(
    claim,
  );
  assert.ok(bandCase, "the claim names a band");
  assert.deepEqual(
    Array.from(
      bandCase[1]!.matchAll(/(?:then|else) '([a-z_]+)'/gu),
      (match) => match[1]!,
    ),
    [...marketCompanyEnrichmentWorkBands],
  );
  const identity = functionBody(sql, "market_company_enrichment_crust_id");
  assert.deepEqual(
    Array.from(identity.matchAll(/then '([a-z_]+)'/gu), (match) => match[1]!)
      .concat(
        Array.from(
          identity.matchAll(/else '([a-z_]+)'/gu),
          (match) => match[1]!,
        ),
      )
      .sort(),
    sorted(marketCompanyEnrichmentIdentityStates),
  );
});

test("the bounds of a call and of a stored answer are the domain's", async () => {
  const sql = await enrichmentMigration();
  const claim = functionBody(sql, "claim_market_company_enrichments");
  assert.match(
    claim,
    new RegExp(
      `p_limit not between 1 and ${marketCompanyEnrichmentClaimLimitMaximum}\\b`,
      "u",
    ),
  );
  assert.match(
    claim,
    new RegExp(
      `cardinality\\(excluded_ids\\) > ${marketCompanyEnrichmentExcludedMaximum}\\b`,
      "u",
    ),
  );
  assert.match(
    claim,
    new RegExp(
      `make_interval\\(mins => ${marketCompanyEnrichmentInterruptAfterMinutes}\\)`,
      "u",
    ),
  );
  const payload = functionBody(
    sql,
    "market_company_enrichment_payload_is_valid",
  );
  assert.match(
    payload,
    new RegExp(
      `'fundingRounds'\\) > ${marketCompanyEnrichmentRoundMaximum}\\b`,
      "u",
    ),
  );
  assert.match(
    payload,
    new RegExp(
      `'functionHeadcount'\\) > ${
        marketCompanyEnrichmentLabelMaximum *
        marketCompanyEnrichmentMonthMaximum
      }\\b`,
      "u",
    ),
  );
  assert.match(
    payload,
    new RegExp(
      `'openJobs'\\) > ${marketCompanyEnrichmentMonthMaximum}\\b`,
      "u",
    ),
  );
  assert.match(
    functionBody(sql, "market_company_enrichment_function_point_is_valid"),
    new RegExp(
      `'headcount', ${marketCompanyEnrichmentCountMaximum}\\)[\\s\\S]*between 1 and ${marketCompanyEnrichmentLabelLengthMaximum}|between 1 and ${marketCompanyEnrichmentLabelLengthMaximum}[\\s\\S]*'headcount', ${marketCompanyEnrichmentCountMaximum}\\)`,
      "u",
    ),
  );
  const round = functionBody(sql, "market_company_enrichment_round_is_valid");
  assert.match(
    round,
    new RegExp(`'amountUsd', ${marketCompanyEnrichmentAmountMaximum}\\)`, "u"),
  );
  assert.match(
    round,
    new RegExp(
      `jsonb_array_length\\(p_round -> 'leadInvestors'\\) > ${marketCompanyEnrichmentInvestorMaximum}\\b`,
      "u",
    ),
  );
  assert.match(
    round,
    new RegExp(
      `not between 1 and ${marketCompanyEnrichmentInvestorLengthMaximum}\\b`,
      "u",
    ),
  );
  const investors = functionBody(sql, "market_lead_investors_are_valid");
  assert.match(
    investors,
    new RegExp(
      `between 0 and ${marketCompanyEnrichmentInvestorMaximum}\\b`,
      "u",
    ),
  );
  assert.match(
    investors,
    new RegExp(
      `not between 1 and ${marketCompanyEnrichmentInvestorLengthMaximum}\\b`,
      "u",
    ),
  );
  const points = tableBody(sql, "market_company_function_headcount_points");
  assert.match(
    points,
    new RegExp(
      `headcount between 0 and ${marketCompanyEnrichmentCountMaximum}\\b`,
      "u",
    ),
  );
  assert.match(
    points,
    new RegExp(
      `char_length\\(provider_label\\) between 1 and ${marketCompanyEnrichmentLabelLengthMaximum}\\b`,
      "u",
    ),
  );
  assert.match(
    tableBody(sql, "market_company_open_jobs_points"),
    new RegExp(
      `open_jobs between 0 and ${marketCompanyEnrichmentCountMaximum}\\b`,
      "u",
    ),
  );
  assert.match(
    tableBody(sql, "market_funding_rounds"),
    new RegExp(
      `amount_usd between 0 and ${marketCompanyEnrichmentAmountMaximum}\\b`,
      "u",
    ),
  );
});

test("the closed function list a team point may carry is the domain's, and the provider is crust everywhere", async () => {
  const sql = await enrichmentMigration();
  for (const table of [
    "market_funding_rounds",
    "market_company_function_headcount_points",
    "market_company_open_jobs_points",
  ]) {
    assert.match(tableBody(sql, table), /check \(provider = 'crust'\)/u, table);
  }
  assert.match(
    tableBody(sql, "market_company_function_headcount_points"),
    /private\.talent_role_function_is_known\(function_key\)/u,
  );
  assert.ok(talentFunctionKeys.includes("other"));
});

test("no function of the migration names the evaluator cache, and the funding table is not the checklist's", async () => {
  const sql = await enrichmentMigration();
  const bodies = Array.from(
    sql.matchAll(/\$function\$([\s\S]*?)\$function\$/gu),
    (match) => match[1]!,
  );
  assert.ok(bodies.length > 20);
  for (const body of bodies) {
    for (const word of [
      "company_facts",
      "company_headcount_history",
      "company_funding_rounds",
    ]) {
      assert.equal(body.includes(word), false, word);
    }
  }
  assert.match(sql, /create table app\.market_funding_rounds \(/u);
});
