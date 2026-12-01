import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  contextAskCatalogue,
  contextAskCodes,
  contextAskCodesFor,
  contextAskMemberQuestionCode,
  contextAskOutcomes,
  contextMemberQuestionMaximumCharacters,
  contextOpenAsksMaximum,
  contextRequestAskCodes,
  contextRequestAnswerableAfterFulfilledDays,
  contextRequestCancelReasons,
  contextRequestKinds,
  contextRequestLifetimeDays,
  contextRequestQueuedBy,
  contextRequestResultsMaximum,
  contextRequestStatuses,
} from "@provena/domain";

/**
 * PRO-727. The ask codes, request vocabulary and limits are written in the domain package and as
 * literals in the context requests migration. Nothing generates one from the other, so this test
 * reads the migration and fails when a literal differs from the domain value. The wording of an
 * ask lives only in the domain package.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function requestsMigration(): Promise<string> {
  const names = (await readdir(migrationsUrl)).filter((entry) =>
    entry.endsWith(".sql"),
  );
  const creating: string[] = [];
  for (const name of names.sort()) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    if (sql.includes("create function private.context_ask_codes(")) {
      creating.push(name);
    }
  }
  const newest = creating.at(-1);
  assert.ok(newest, "a migration creates the code list");
  return readFile(new URL(newest, migrationsUrl), "utf8");
}

/** The text of one `create table`, up to the `\n);` that closes it. */
function tableBody(sql: string, name: string): string {
  const start = sql.indexOf(`create table app.${name} (`);
  assert.notEqual(start, -1, `${name} is created`);
  return sql.slice(start, sql.indexOf("\n);", start));
}

/** The body of one function the migration creates, up to its closing `$function$`. */
function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`create function private.${name}(`);
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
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
  const open = text.indexOf("array[", at) + "array".length;
  const list = text.slice(open + 1, text.indexOf("]", open));
  return Array.from(list.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!);
}

/** The day counts of every `interval 'N days'` in a text. */
function dayIntervals(text: string): number[] {
  return Array.from(text.matchAll(/interval '(\d+) days'/gu), (match) =>
    Number(match[1]),
  );
}

test("the code lists in SQL are the domain's nine codes per scope, in order", async () => {
  const codes = functionBody(await requestsMigration(), "context_ask_codes");
  assert.deepEqual(wordsInArray(codes, "when 'company' then"), [
    ...contextAskCodesFor("company"),
  ]);
  assert.deepEqual(wordsInArray(codes, "when 'role' then"), [
    ...contextAskCodesFor("role"),
  ]);
});

/** The text of the newest migration whose text satisfies a test, with its file name. */
async function newestMigrationWhere(
  includes: string,
): Promise<{ name: string; sql: string }> {
  const names = (await readdir(migrationsUrl)).filter((entry) =>
    entry.endsWith(".sql"),
  );
  let found: { name: string; sql: string } | null = null;
  for (const name of names.sort()) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    if (sql.includes(includes)) found = { name, sql };
  }
  assert.ok(found, `a migration holds ${includes}`);
  return found;
}

test("the ask table checks the catalogue's codes and the member question, and keeps no wording", async () => {
  const asks = tableBody(await requestsMigration(), "context_request_asks");
  assert.deepEqual(
    wordsAfter(asks, "context_request_asks_code_check check ("),
    [...contextAskCodes],
  );
  for (const entry of contextAskCatalogue) {
    assert.equal(asks.includes(entry.text), false, entry.code);
  }
  assert.equal(asks.includes("question_text"), false);
  const { sql: current } = await newestMigrationWhere(
    "add constraint context_request_asks_code_check check (",
  );
  assert.deepEqual(
    wordsAfter(
      current,
      "add constraint context_request_asks_code_check check (",
    ),
    [...contextRequestAskCodes],
  );
  assert.equal(contextAskMemberQuestionCode, "member_question");
  for (const entry of contextAskCatalogue) {
    assert.equal(current.includes(entry.text), false, entry.code);
  }
  assert.match(
    asks,
    new RegExp(
      `context_request_asks_position_check check \\(position between 1 and ${String(contextRequestResultsMaximum)}\\)`,
      "u",
    ),
  );
});

test("a request has exactly the domain's kinds, states and cancel reasons", async () => {
  const requests = tableBody(await requestsMigration(), "context_requests");
  assert.deepEqual(
    wordsAfter(requests, "context_requests_kind_check check ("),
    [...contextRequestKinds],
  );
  assert.deepEqual(
    wordsAfter(requests, "context_requests_status_check check ("),
    [...contextRequestStatuses],
  );
  assert.deepEqual(
    wordsAfter(
      requests,
      "context_requests_cancel_reason_check check (\n    cancel_reason is null or cancel_reason in (",
    ),
    [...contextRequestCancelReasons],
  );
});

test("only the member question holds text, and its length is the domain's", async () => {
  const { sql } = await newestMigrationWhere(
    "context_request_asks_question_text_check",
  );
  assert.match(
    sql,
    /\(ask_code = 'member_question'\) = \(question_text is not null or question_cleared_at is not null\)/u,
  );
  assert.match(sql, /question_text is null or question_cleared_at is null/u);
  const lengths = Array.from(
    sql.matchAll(
      /char_length\((?:p_)?question_text\) (not )?between 1 and (\d+)/gu,
    ),
    (match) => Number(match[2]),
  );
  assert.deepEqual(lengths, [
    contextMemberQuestionMaximumCharacters,
    contextMemberQuestionMaximumCharacters,
  ]);
});

/** The code points a bracket expression of `\\xNN`, `\\uNNNN` and `\\UNNNNNNNN` escapes covers. */
function coveredCodePoints(expression: string): (codePoint: number) => boolean {
  const ranges: [number, number][] = [];
  const escape = /\\(?:x([0-9a-f]{2})|u([0-9a-f]{4})|U([0-9a-f]{8}))/gu;
  const points = Array.from(expression.matchAll(escape), (match) => ({
    at: match.index,
    end: match.index + match[0].length,
    value: Number.parseInt(match[1] ?? match[2] ?? match[3] ?? "", 16),
  }));
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index]!;
    const next = points[index + 1];
    if (
      next !== undefined &&
      expression[point.end] === "-" &&
      next.at === point.end + 1
    ) {
      ranges.push([point.value, next.value]);
      index += 1;
    } else {
      ranges.push([point.value, point.value]);
    }
  }
  return (codePoint) =>
    ranges.some(([low, high]) => codePoint >= low && codePoint <= high);
}

test("the question text check refuses every control, format and default-ignorable character, in the table and the door", async () => {
  const { sql } = await newestMigrationWhere(
    "context_request_asks_question_text_check",
  );
  const classes = Array.from(
    sql.matchAll(/!?~ '(\[\\x01-\\x09[^']*\])'/gu),
    (match) => match[1]!,
  );
  assert.equal(classes.length, 2, "the table check and the door each hold it");
  assert.equal(classes[0], classes[1], "and it is the same class");
  const covered = coveredCodePoints(classes[0]!);
  for (let codePoint = 1; codePoint <= 0x10ffff; codePoint += 1) {
    if (codePoint === 0x0a || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
      assert.equal(covered(codePoint), false, `U+${codePoint.toString(16)}`);
      continue;
    }
    if (
      /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u.test(
        String.fromCodePoint(codePoint),
      )
    ) {
      assert.equal(covered(codePoint), true, `U+${codePoint.toString(16)}`);
    }
  }
  assert.equal(covered(0x41), false);
  assert.equal(covered(0x1f600), false);
});

test("the question text check repeats the contact detail patterns, and the domain adds links", async () => {
  const { sql } = await newestMigrationWhere(
    "context_request_asks_question_text_check",
  );
  const brains = await newestMigrationWhere(
    "contact_email_pattern constant text :=",
  );
  const email = /contact_email_pattern constant text :=\s*'([^']*)'/u.exec(
    brains.sql,
  )?.[1];
  assert.ok(email);
  const checked = [
    `!~* '${email}'`,
    "!~ '\\+?[0-9][0-9 ().-]{7,}[0-9]'",
    "!~* 'https?://'",
    "!~* '\\mwww\\.'",
  ];
  const door = [
    `~* '${email}'`,
    "~ '\\+?[0-9][0-9 ().-]{7,}[0-9]'",
    "~* 'https?://'",
    "~* '\\mwww\\.'",
  ];
  for (const pattern of [...checked, ...door]) {
    assert.ok(sql.includes(pattern), pattern);
  }
});

test("a follow-up is queued by the build or by a Member, for the domain's lifetime", async () => {
  const { sql } = await newestMigrationWhere(
    "create function private.queue_context_follow_up(",
  );
  assert.deepEqual(
    wordsAfter(sql, "add constraint context_requests_queued_by_check check ("),
    [...contextRequestQueuedBy],
  );
  assert.deepEqual(dayIntervals(functionBody(sql, "queue_context_follow_up")), [
    contextRequestLifetimeDays,
  ]);
  assert.ok(contextRequestKinds.includes("follow_up"));
});

test("a result has exactly the domain's outcomes, in the table and in the report door", async () => {
  const sql = await requestsMigration();
  assert.deepEqual(
    wordsAfter(
      tableBody(sql, "context_ask_results"),
      "context_ask_results_outcome_check check (",
    ),
    [...contextAskOutcomes],
  );
  assert.deepEqual(
    wordsInArray(
      functionBody(sql, "record_context_ask_results"),
      "<> all (array[",
    ),
    [...contextAskOutcomes],
  );
});

test("the request lifetime and the answerable window are the domain's days", async () => {
  const sql = await requestsMigration();
  assert.deepEqual(dayIntervals(tableBody(sql, "context_requests")), [
    contextRequestLifetimeDays,
  ]);
  assert.deepEqual(dayIntervals(functionBody(sql, "queue_context_request")), [
    contextRequestLifetimeDays,
  ]);
  assert.deepEqual(
    dayIntervals(functionBody(sql, "context_request_answerable")),
    [contextRequestAnswerableAfterFulfilledDays],
  );
});

test("the report and read limits are the domain's", async () => {
  const sql = await requestsMigration();
  assert.match(
    functionBody(sql, "record_context_ask_results"),
    new RegExp(
      `jsonb_array_length\\(p_results\\) not between 1 and ${String(contextRequestResultsMaximum)}`,
      "u",
    ),
  );
  const load = functionBody(sql, "load_open_context_asks");
  assert.match(
    load,
    new RegExp(`limit ${String(contextOpenAsksMaximum)}\\)`, "u"),
  );
  assert.match(
    load,
    new RegExp(`probe_count > ${String(contextOpenAsksMaximum)}`, "u"),
  );
  assert.match(
    load,
    new RegExp(`limit ${String(contextOpenAsksMaximum + 1)}\\)`, "u"),
  );
  assert.match(
    functionBody(sql, "sweep_context_requests"),
    /p_limit not between 1 and 500/u,
  );
});

/**
 * The newest migration that defines a function, whether it created it or replaced it, and the body
 * of that definition.
 */
async function newestDefinition(name: string): Promise<string> {
  const names = (await readdir(migrationsUrl)).filter((entry) =>
    entry.endsWith(".sql"),
  );
  const pattern = new RegExp(
    `create (?:or replace )?function private\\.${name}\\(`,
    "u",
  );
  let body: string | null = null;
  for (const file of names.sort()) {
    const sql = await readFile(new URL(file, migrationsUrl), "utf8");
    const found = pattern.exec(sql);
    if (found === null) continue;
    const end = sql.indexOf(
      "$function$;",
      sql.indexOf("$function$", found.index) + 1,
    );
    assert.notEqual(end, -1, `${name} ends in ${file}`);
    body = sql.slice(found.index, end);
  }
  assert.ok(body, `a migration defines ${name}`);
  return body;
}

test("the current read of open asks keeps the domain's limit after a replacement", async () => {
  const load = await newestDefinition("load_open_context_asks");
  assert.match(
    load,
    new RegExp(`limit ${String(contextOpenAsksMaximum)}\\) as page`, "u"),
  );
  assert.match(
    load,
    new RegExp(`probe_count > ${String(contextOpenAsksMaximum)}`, "u"),
  );
  assert.match(
    load,
    new RegExp(`limit ${String(contextOpenAsksMaximum + 1)}\\)`, "u"),
  );
  assert.match(load, /'companyName'/u);
  assert.match(load, /'roleReference'/u);
  assert.match(load, /'questionText', ask_row\.question_text/u);
});
