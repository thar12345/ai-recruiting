import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  contextItemExtractionJsonSchema,
  contextBrainBuildRequestedEventName,
  contextItemExtractionRequestedEventName,
} from "@provena/contracts";
import {
  contextBrainCompanySections,
  contextBrainRoleSections,
  contextExtractionDailyCallCeilingPerCompany,
  contextExtractionErrorCodes,
  contextExtractionFactsPerWindowMaximum,
  contextExtractionLeaseSeconds,
  contextExtractionRequeueBatchMaximum,
  contextExtractionRequeueGraceMinutes,
  contextExtractionRolesMaximum,
  contextExtractionStatuses,
  contextExtractionWindowAttemptsMaximum,
  contextExtractionWindowMaximumCharacters,
  contextExtractionWindowOverlapSegments,
  contextExtractionWindowsMaximum,
  contextExtractionWindowStatuses,
  contextFactQuoteMaximumCharacters,
  contextFactQuoteMinimumCharacters,
  contextFactStatementMaximumCharacters,
  contextFactStoredQuotesPerFactMaximum,
  contextFactSubjects,
} from "@provena/domain";

/**
 * PRO-733. The extraction vocabulary and limits are written in the domain package and as literals
 * in the context item extraction migration. Nothing generates one from the other, so this test
 * reads the migration and fails when a literal differs from the domain value. It also pins the
 * prompt row's embedded schema to the contract, the Responses adapter's schema name to it, the
 * job type and events to the registry, and the contact-detail patterns to the Context Brain's.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);
const migrationName = "context item extraction";

async function migrationWith(anchor: string, description: string) {
  const names = (await readdir(migrationsUrl)).filter((entry) =>
    entry.endsWith(".sql"),
  );
  const creating: string[] = [];
  for (const name of names.sort()) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    if (sql.includes(anchor)) creating.push(name);
  }
  const newest = creating.at(-1);
  assert.ok(newest, description);
  return readFile(new URL(newest, migrationsUrl), "utf8");
}

function extractionMigration(): Promise<string> {
  return migrationWith(
    "create table app.context_item_extractions (",
    `a migration creates the ${migrationName} tables`,
  );
}

function tableBody(sql: string, name: string): string {
  const start = sql.indexOf(`create table app.${name} (`);
  assert.notEqual(start, -1, `${name} is created`);
  return sql.slice(start, sql.indexOf("\n);", start));
}

function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`create function private.${name}(`);
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

function commentOn(sql: string, signature: string): string {
  const start = sql.indexOf(`comment on function private.${signature} is`);
  assert.notEqual(start, -1, `${signature} has a comment`);
  const open = sql.indexOf("'", start);
  let end = open + 1;
  while (end < sql.length) {
    if (sql[end] === "'") {
      if (sql[end + 1] === "'") {
        end += 2;
        continue;
      }
      break;
    }
    end += 1;
  }
  return sql.slice(open + 1, end);
}

function wordsIn(text: string, anchor: string): string[] {
  const at = text.indexOf(anchor);
  assert.notEqual(at, -1, `${anchor} is present`);
  const match = /\bin \(([^)]*)\)/u.exec(text.slice(at));
  assert.ok(match, `${anchor} has a list`);
  return Array.from(match[1]!.matchAll(/'([a-z_]+)'/gu), (item) => item[1]!);
}

function rangeAfter(text: string, anchor: string): [number, number] {
  const at = text.indexOf(anchor);
  assert.notEqual(at, -1, `${anchor} is present`);
  const match = /between (\d+) and (\d+)/u.exec(text.slice(at));
  assert.ok(match, `${anchor} has a range`);
  return [Number(match[1]), Number(match[2])];
}

function outcomesOf(comment: string): string[] {
  const match = /Outcomes: ([a-z_, ]+)\./u.exec(comment);
  assert.ok(match, "the comment lists its outcomes");
  return match[1]!.split(", ");
}

function constant(body: string, name: string): number {
  const match = new RegExp(`${name} constant integer := (\\d+);`, "u").exec(
    body,
  );
  assert.ok(match, `${name} is a constant`);
  return Number(match[1]);
}

test("the extraction has exactly the domain's statuses, window statuses, error codes and subjects", async () => {
  const sql = await extractionMigration();
  const extractions = tableBody(sql, "context_item_extractions");
  assert.deepEqual(
    wordsIn(extractions, "context_item_extractions_status_check"),
    [...contextExtractionStatuses],
  );
  assert.deepEqual(
    wordsIn(extractions, "context_item_extractions_error_code_check"),
    [...contextExtractionErrorCodes],
  );
  assert.deepEqual(
    wordsIn(
      tableBody(sql, "context_item_extraction_windows"),
      "context_item_extraction_windows_status_check",
    ),
    [...contextExtractionWindowStatuses],
  );
  const facts = tableBody(sql, "context_facts");
  assert.deepEqual(wordsIn(facts, "context_facts_scope_check"), [
    "company",
    "role",
  ]);
  assert.deepEqual(
    wordsIn(facts, "context_facts_subject_check"),
    contextFactSubjects.filter((subject) => subject !== "private_individual"),
  );
});

test("a fact's sections are the Context Brain's, read from the one SQL list", async () => {
  const sql = await extractionMigration();
  const facts = tableBody(sql, "context_facts");
  assert.match(
    facts,
    /section_key = any \(private\.context_brain_section_keys\(scope\)\)/u,
  );
  assert.match(
    functionBody(sql, "context_extraction_fact_is_valid"),
    /\(p_fact ->> 'sectionKey'\) = any \(private\.context_brain_section_keys\(fact_scope\)\)/u,
  );
  const brains = await migrationWith(
    "create function private.context_brain_section_keys(",
    "a migration lists the Brain sections",
  );
  for (const section of [
    ...contextBrainCompanySections,
    ...contextBrainRoleSections,
  ])
    assert.ok(brains.includes(`'${section}'`), section);
});

test("the extraction limits are the domain's", async () => {
  const sql = await extractionMigration();
  const extractions = tableBody(sql, "context_item_extractions");
  const windows = tableBody(sql, "context_item_extraction_windows");
  const facts = tableBody(sql, "context_facts");
  const quotes = tableBody(sql, "context_fact_quotes");
  const plan = functionBody(sql, "plan_context_extraction_windows");
  const begin = functionBody(sql, "begin_context_extraction_window");
  const record = functionBody(sql, "record_context_extraction_window");
  const valid = functionBody(sql, "context_extraction_fact_is_valid");
  const start = functionBody(sql, "start_context_item_extraction");
  const requeue = functionBody(sql, "requeue_context_item_extractions");

  assert.deepEqual(
    rangeAfter(extractions, "context_item_extractions_window_count_check"),
    [1, contextExtractionWindowsMaximum],
  );
  assert.deepEqual(
    rangeAfter(windows, "context_item_extraction_windows_number_check"),
    [1, contextExtractionWindowsMaximum],
  );
  assert.deepEqual(
    rangeAfter(windows, "context_item_extraction_windows_attempt_check"),
    [0, contextExtractionWindowAttemptsMaximum],
  );
  assert.deepEqual(rangeAfter(facts, "context_facts_statement_check"), [
    1,
    contextFactStatementMaximumCharacters,
  ]);
  assert.deepEqual(rangeAfter(quotes, "context_fact_quotes_quote_check"), [
    contextFactQuoteMinimumCharacters,
    contextFactQuoteMaximumCharacters,
  ]);

  assert.equal(
    constant(plan, "character_budget"),
    contextExtractionWindowMaximumCharacters,
  );
  assert.equal(
    constant(plan, "overlap_segments"),
    contextExtractionWindowOverlapSegments,
  );
  assert.equal(
    constant(plan, "plan_limit"),
    contextExtractionWindowsMaximum + 1,
  );
  assert.equal(
    constant(start, "window_maximum"),
    contextExtractionWindowsMaximum,
  );
  assert.equal(constant(start, "lease_seconds"), contextExtractionLeaseSeconds);
  assert.equal(constant(begin, "lease_seconds"), contextExtractionLeaseSeconds);
  assert.equal(
    constant(begin, "daily_ceiling"),
    contextExtractionDailyCallCeilingPerCompany,
  );
  assert.equal(
    constant(begin, "attempts_maximum"),
    contextExtractionWindowAttemptsMaximum,
  );
  assert.equal(constant(begin, "role_maximum"), contextExtractionRolesMaximum);
  assert.equal(
    constant(record, "facts_maximum"),
    contextExtractionFactsPerWindowMaximum,
  );
  assert.equal(
    constant(record, "stored_quotes_maximum"),
    contextFactStoredQuotesPerFactMaximum,
  );

  assert.match(
    valid,
    new RegExp(
      `char_length\\(statement_text\\) not between 1 and ${contextFactStatementMaximumCharacters}`,
      "u",
    ),
  );
  assert.match(
    valid,
    new RegExp(
      `char_length\\(quote_text\\) not between ${contextFactQuoteMinimumCharacters} and ${contextFactQuoteMaximumCharacters}`,
      "u",
    ),
  );
  assert.match(
    valid,
    new RegExp(
      `quote_total not between 1 and ${contextFactStoredQuotesPerFactMaximum}`,
      "u",
    ),
  );
  assert.match(
    requeue,
    new RegExp(
      `p_limit not between 1 and ${contextExtractionRequeueBatchMaximum}`,
      "u",
    ),
  );
  assert.match(
    requeue,
    new RegExp(
      `grace constant interval := interval '${contextExtractionRequeueGraceMinutes} minutes';`,
      "u",
    ),
  );
  assert.equal(contextExtractionFactsPerWindowMaximum, 60);
});

test("the contact-detail patterns are the Context Brain's, in a statement and in a quote", async () => {
  const sql = await extractionMigration();
  const brains = await migrationWith(
    "create function private.store_context_brain_version(",
    "a migration holds the Context Brain writer",
  );
  const pattern = (text: string) =>
    Array.from(
      text.matchAll(
        /(item_text|statement_text|quote_text) (~\*?) ('[^']*'|contact_email_pattern)/gu,
      ),
      (match) => `${match[2]} ${match[3]}`,
    ).filter((found) => /contact_email_pattern|\\\+\?|linkedin/u.test(found));
  const emailPattern = (text: string) =>
    /contact_email_pattern constant text :=\s*('[^']*');/u.exec(text)?.[1];
  const writer = functionBody(brains, "store_context_brain_version");
  const reference = pattern(writer);
  assert.equal(reference.length, 3);
  const valid = functionBody(sql, "context_extraction_fact_is_valid");
  assert.ok(emailPattern(writer));
  assert.equal(emailPattern(valid), emailPattern(writer));
  assert.deepEqual(pattern(valid), [...reference, ...reference]);
});

test("the prompt row embeds the contract's schema and the reviewed template", async () => {
  const sql = await extractionMigration();
  const schema =
    /new_schema constant jsonb := \$schema\$(.*?)\$schema\$::jsonb;/su.exec(
      sql,
    );
  assert.ok(schema, "the schema is embedded");
  assert.deepEqual(JSON.parse(schema[1]!), contextItemExtractionJsonSchema);

  const template =
    /new_prompt constant text := \$prompt\$(.*?)\$prompt\$;/su.exec(sql);
  assert.ok(template, "the template is embedded");
  const hash = createHash("sha256").update(template[1]!, "utf8").digest("hex");
  assert.match(
    sql,
    new RegExp(`reviewed_template_hash constant text := '${hash}';`, "u"),
  );
  assert.ok(template[1]!.includes('starts with "untrusted"'));
  assert.ok(template[1]!.includes('"private_individual"'));

  assert.match(
    sql,
    /'ac000000-0000-4000-8000-000000000001'::uuid, 'context_item_extraction', 1, 'openai',\s*'gpt-5\.6-luna', new_prompt, new_schema, new_schema_hash, 'low',/u,
  );
  const tap = await readFile(
    new URL(
      "../../supabase/tests/371_context_item_extraction.test.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.ok(
    tap.includes(`'${hash}'`),
    "the pgTAP suite pins the same template hash",
  );
});

test("the job type and the events are the registry's and the function's", async () => {
  const sql = await extractionMigration();
  const workflow = await readFile(
    new URL(
      "../../apps/workflows/src/inngest/extract-context-item.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(workflow, /id: "extract-context-item-v1"/u);
  assert.match(sql, /job_type <> 'extract-context-item-v1'/u);
  assert.match(
    sql,
    /new_job_id, 'extract-context-item-v1', 'bulk', 'context_item_extraction'/u,
  );
  assert.equal(
    contextItemExtractionRequestedEventName,
    "provena/context-item.extraction.requested.v1",
  );
  assert.equal(
    contextBrainBuildRequestedEventName,
    "provena/context-brain.build.requested.v1",
  );
  assert.ok(sql.includes(`'${contextItemExtractionRequestedEventName}'`));
  assert.ok(sql.includes(`'${contextBrainBuildRequestedEventName}'`));
  const adapter = await readFile(
    new URL(
      "../../packages/integrations/src/context-brain/openai-context-extraction.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(
    adapter,
    /name: `context_item_extraction_v\$\{request\.schemaVersion\}`/u,
  );
  assert.match(
    adapter,
    /const efforts = \["low", "medium", "high"\] as const;/u,
  );
});

test("the doors list the outcomes the application and repository parse", async () => {
  const sql = await extractionMigration();
  const outcomes = (signature: string) =>
    outcomesOf(commentOn(sql, signature)).sort();
  assert.deepEqual(
    outcomes("start_context_item_extraction(uuid, uuid, text, uuid)"),
    [
      "already_ended",
      "already_extracted",
      "busy",
      "claimed",
      "invalid_request",
      "item_too_large",
      "not_extractable",
      "not_found",
      "prompt_unavailable",
    ],
  );
  assert.deepEqual(
    outcomes("begin_context_extraction_window(uuid, text, integer)"),
    [
      "already_recorded",
      "begun",
      "failed",
      "invalid_request",
      "item_unavailable",
      "not_found",
      "spend_ceiling_reached",
      "stale",
    ],
  );
  assert.deepEqual(
    outcomes(
      "record_context_extraction_window(uuid, text, integer, uuid, text, text, boolean, jsonb, jsonb, integer, integer, text, text, bigint, text)",
    ),
    [
      "already_recorded",
      "failed",
      "invalid_request",
      "item_unavailable",
      "not_found",
      "recorded",
      "retry",
      "stale",
    ],
  );
  assert.deepEqual(
    outcomes("complete_context_item_extraction(uuid, text, uuid)"),
    [
      "extracted",
      "invalid_request",
      "item_unavailable",
      "not_found",
      "replayed",
      "stale",
      "windows_pending",
    ],
  );
  assert.deepEqual(
    outcomes("dead_letter_context_item_extraction(uuid, text)"),
    [
      "dead_lettered",
      "invalid_request",
      "not_eligible",
      "not_found",
      "replayed",
    ],
  );
  assert.deepEqual(
    outcomes("requeue_context_item_extractions(integer, uuid)"),
    ["invalid_request", "requeued"],
  );
  assert.deepEqual(
    outcomes("retry_context_item_extraction(uuid, uuid, uuid, uuid)"),
    [
      "actor_forbidden",
      "already_extracted",
      "already_queued",
      "invalid_request",
      "not_extractable",
      "not_found",
      "queued",
    ],
  );
});

test("the record door takes the failure codes of a call and the counts the application sends", async () => {
  const sql = await extractionMigration();
  const record = functionBody(sql, "record_context_extraction_window");
  const failures = /p_error_code not in \(([^)]*)\)/u.exec(record);
  assert.ok(failures, "the door lists the failure codes of a call");
  const codes = Array.from(
    failures[1]!.matchAll(/'([a-z_]+)'/gu),
    (item) => item[1],
  );
  assert.deepEqual(codes, [
    "configuration_unavailable",
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_incomplete",
    "provider_permission_denied",
    "provider_rate_limited",
    "provider_refused",
    "provider_timeout",
    "provider_unavailable",
    "provider_unknown_failure",
    "context_extraction_output_invalid",
  ]);
  for (const code of codes)
    assert.ok(
      (contextExtractionErrorCodes as readonly string[]).includes(code!),
      code,
    );
  assert.match(
    record,
    /array\['duplicate', 'privateIndividual', 'refused', 'returned', 'scope', 'unquoted'\]/u,
  );
});
