import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  contextCallLogRetentionDays,
  contextDeletionProcessingOutcomes,
  contextDeletionRequestOutcomes,
  contextDeletionScopes,
  contextExpiredRecordBatchMaximum,
  contextExpiredRecordOutcomes,
  contextItemReceivingLifetimeHours,
  contextMemberQuestionRetentionDays,
  contextRedactionCauses,
  contextRefusalRetentionDays,
  contextRetentionBatchItemMaximum,
  contextRetentionCompanyScanMaximum,
  contextRetentionDays,
  contextRetentionRedactionOutcomes,
  contextRetentionSweptIdempotencyScopes,
  mcpAuthorizationRequestRetentionHours,
} from "@provena/domain";

/**
 * PRO-730. The retention periods, the scopes and causes of a redaction, the answers of the four
 * doors and their batch ceilings are written in the domain package and as literals in the context
 * retention migration. Nothing generates one from the other, so this test reads the newest
 * definition of every object and fails when a literal differs from the domain value.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

type Migration = Readonly<{ name: string; sql: string }>;

async function migrations(): Promise<readonly Migration[]> {
  const names = (await readdir(migrationsUrl)).filter((entry) =>
    entry.endsWith(".sql"),
  );
  return Promise.all(
    names.sort().map(async (name) => ({
      name,
      sql: await readFile(new URL(name, migrationsUrl), "utf8"),
    })),
  );
}

/** The migration that adds retention: the only one that creates its table. */
async function retentionMigration(): Promise<string> {
  const found = (await migrations()).filter((migration) =>
    migration.sql.includes("create table app.context_redactions ("),
  );
  assert.equal(found.length, 1, "one migration creates the redaction table");
  return found[0]!.sql;
}

/** The newest definition of a function, created or replaced, up to its closing `$function$`. */
async function newestFunction(name: string): Promise<string> {
  const pattern = new RegExp(
    `create (?:or replace )?function private\\.${name}\\(`,
    "gu",
  );
  let found: string | null = null;
  for (const migration of await migrations())
    for (const match of migration.sql.matchAll(pattern)) {
      const end = migration.sql.indexOf(
        "$function$;",
        migration.sql.indexOf("$function$", match.index) + 1,
      );
      assert.notEqual(end, -1, `${name} ends`);
      found = migration.sql.slice(match.index, end);
    }
  assert.ok(found, `${name} is created`);
  return found;
}

/** The comment of the newest migration that comments one function, as the stored text. */
async function commentOn(signature: string): Promise<string> {
  const anchor = `comment on function private.${signature} is`;
  const newest = (await migrations()).findLast((migration) =>
    migration.sql.includes(anchor),
  );
  assert.ok(newest, `${signature} has a comment`);
  const start = newest.sql.indexOf(anchor);
  const open = newest.sql.indexOf("'", start);
  let end = open + 1;
  while (end < newest.sql.length) {
    if (newest.sql[end] === "'") {
      if (newest.sql[end + 1] === "'") {
        end += 2;
        continue;
      }
      break;
    }
    end += 1;
  }
  return newest.sql.slice(open + 1, end);
}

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
  return Array.from(list.matchAll(/'([a-z_.]+)'/gu), (match) => match[1]!);
}

/** The quoted words of the first `array[...]` after an anchor. */
function wordsInArray(text: string, anchor: string): string[] {
  const at = text.indexOf(anchor);
  assert.notEqual(at, -1, `${anchor} is present`);
  const open = text.indexOf("array[", at) + "array".length;
  const list = text.slice(open + 1, text.indexOf("]", open));
  return Array.from(list.matchAll(/'([a-z_.]+)'/gu), (match) => match[1]!);
}

/** The closed outcomes a body returns as `'outcome', '<word>'`. */
function returnedOutcomes(body: string): string[] {
  return Array.from(
    new Set(
      Array.from(
        body.matchAll(/'outcome', '([a-z_]+)'/gu),
        (match) => match[1]!,
      ),
    ),
  ).sort();
}

/** The words a function's comment lists after `Outcomes: `, up to the full stop. */
function listedOutcomes(comment: string): string[] {
  const start = comment.indexOf("Outcomes: ") + "Outcomes: ".length;
  assert.ok(start > "Outcomes: ".length - 1, "the comment lists outcomes");
  return comment.slice(start, comment.indexOf(".", start)).split(", ").sort();
}

/** The numbers of every `interval 'N unit'` literal in a text. */
function intervals(text: string, unit: string): number[] {
  return Array.from(
    text.matchAll(new RegExp(`interval '(\\d+) ${unit}'`, "gu")),
    (match) => Number(match[1]),
  );
}

/** The text between two anchors, the first included. */
function between(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  assert.notEqual(start, -1, `${from} is present`);
  const end = text.indexOf(to, start + from.length);
  assert.notEqual(end, -1, `${to} follows ${from}`);
  return text.slice(start, end);
}

const doors = [
  {
    name: "request_context_deletion",
    signature:
      "request_context_deletion(uuid, uuid, uuid, text, uuid, uuid, uuid, uuid)",
    outcomes: contextDeletionRequestOutcomes,
  },
  {
    name: "process_context_deletion_requests",
    signature: "process_context_deletion_requests(integer, uuid)",
    outcomes: contextDeletionProcessingOutcomes,
  },
  {
    name: "redact_expired_context_items",
    signature: "redact_expired_context_items(integer, uuid)",
    outcomes: contextRetentionRedactionOutcomes,
  },
  {
    name: "delete_expired_context_records",
    signature: "delete_expired_context_records(integer, uuid)",
    outcomes: contextExpiredRecordOutcomes,
  },
] as const;

test("each retention door's comment lists exactly the outcomes it returns and the domain names", async () => {
  for (const door of doors) {
    const returned = returnedOutcomes(await newestFunction(door.name));
    assert.deepEqual(
      returned,
      [...door.outcomes].sort(),
      `${door.name} returns`,
    );
    assert.deepEqual(
      listedOutcomes(await commentOn(door.signature)),
      returned,
      `${door.name} documents`,
    );
  }
});

test("a redaction has exactly the domain's causes and scopes everywhere the migration writes them", async () => {
  const sql = await retentionMigration();
  const table = tableBody(sql, "context_redactions");
  assert.deepEqual(
    wordsAfter(table, "context_redactions_cause_check check ("),
    [...contextRedactionCauses],
  );
  assert.deepEqual(
    wordsAfter(table, "context_redactions_scope_check check ("),
    [...contextDeletionScopes],
  );
  assert.deepEqual(
    wordsAfter(table, "context_redactions_status_check check ("),
    ["pending", "completed"],
  );
  assert.deepEqual(
    wordsAfter(
      sql,
      "context_items_redaction_reason_check check (\n    redaction_reason is null or redaction_reason in (",
    ),
    [...contextRedactionCauses],
  );
  const request = await newestFunction("request_context_deletion");
  assert.deepEqual(wordsInArray(request, "p_scope <> all ("), [
    ...contextDeletionScopes,
  ]);
});

test("the redaction table holds ids, counts and closed words, never text", async () => {
  const table = tableBody(await retentionMigration(), "context_redactions");
  const textColumns = Array.from(
    table.matchAll(/^ {2}([a-z_]+) text\b/gmu),
    (match) => match[1]!,
  );
  assert.deepEqual(textColumns, ["cause", "scope", "status"]);
});

test("the periods in SQL are the domain's", async () => {
  const sql = await retentionMigration();
  const helper = await newestFunction("context_retention_expires_at");
  assert.deepEqual(intervals(helper, "days"), [contextRetentionDays]);
  const itemHelper = await newestFunction("context_item_retention_expires_at");
  assert.deepEqual(intervals(itemHelper, "days"), [contextRetentionDays]);
  const sweep = await newestFunction("delete_expired_context_records");
  const refusals = between(
    sweep,
    "delete from app.context_item_refusals",
    "get diagnostics refusal_total",
  );
  const calls = between(
    sweep,
    "delete from app.client_connection_calls",
    "get diagnostics call_total",
  );
  const authorization = between(
    sweep,
    "delete from app.mcp_oauth_authorization_requests",
    "get diagnostics authorization_total",
  );
  assert.deepEqual(intervals(refusals, "days"), [contextRefusalRetentionDays]);
  assert.deepEqual(intervals(calls, "days"), [contextCallLogRetentionDays]);
  assert.deepEqual(intervals(authorization, "hours"), [
    mcpAuthorizationRequestRetentionHours,
  ]);
  const questions = between(
    sweep,
    "update app.context_request_asks",
    "get diagnostics question_total",
  );
  assert.deepEqual(intervals(questions, "days"), [
    contextMemberQuestionRetentionDays,
  ]);
  assert.deepEqual(intervals(sweep, "days").sort(), [
    contextCallLogRetentionDays,
    contextMemberQuestionRetentionDays,
    contextRefusalRetentionDays,
  ]);
  // An item still receiving is deleted when its own expiry has passed, which the items migration
  // sets at the domain's lifetime from the first part.
  assert.match(sweep, /item_row\.receiving_expires_at <= now_at/u);
  const items = (await migrations()).find((migration) =>
    migration.sql.includes("create table app.context_items ("),
  );
  assert.ok(items);
  assert.deepEqual(
    intervals(
      between(
        items.sql,
        "context_items_receiving_expiry check (",
        "constraint context_items_content check",
      ),
      "hours",
    ),
    [contextItemReceivingLifetimeHours],
  );
  assert.ok(
    sql.includes("comment on function private.context_retention_expires_at"),
  );
});

test("the batch ceilings are the domain's", async () => {
  const process = await newestFunction("process_context_deletion_requests");
  const redact = await newestFunction("redact_expired_context_items");
  const sweep = await newestFunction("delete_expired_context_records");
  for (const body of [process, redact])
    assert.match(
      body,
      new RegExp(
        `p_limit not between 1 and ${contextRetentionBatchItemMaximum}\\b`,
        "u",
      ),
    );
  assert.match(
    sweep,
    new RegExp(
      `p_limit not between 1 and ${contextExpiredRecordBatchMaximum}\\b`,
      "u",
    ),
  );
  assert.match(
    redact,
    new RegExp(
      `scan_maximum constant integer := ${contextRetentionCompanyScanMaximum};`,
      "u",
    ),
  );
  for (const door of [process, redact])
    assert.match(
      door,
      /jsonb_build_object\('outcome', 'invalid_request'\)/u,
      "a bad limit is an answer, not an error",
    );
});

test("the sweep deletes the idempotency scopes the doors record", async () => {
  const sweep = await newestFunction("delete_expired_context_records");
  const swept = wordsInArray(
    between(
      sweep,
      "delete from app.idempotency_records",
      "get diagnostics idempotency_total",
    ),
    "record_row.scope = any (",
  );
  assert.deepEqual(swept, [...contextRetentionSweptIdempotencyScopes]);
  for (const [scope, door] of [
    ["context_item.submit", "accept_context_item_part"],
    ["context_item.member_add", "add_member_context_item"],
    ["context_deletion.request", "request_context_deletion"],
  ] as const) {
    assert.ok(
      (await newestFunction(door)).includes(`'${scope}'`),
      `${door} records ${scope}`,
    );
  }
});

test("every removal path withdraws the Brain versions that cite the item", async () => {
  for (const door of [
    "remove_member_context_item",
    "process_context_deletion_requests",
  ] as const) {
    const body = await newestFunction(door);
    assert.ok(
      body.includes("private.withdraw_context_brain_versions("),
      `${door} withdraws citing versions`,
    );
    assert.ok(
      body.includes("quote_removed_at = now_at"),
      `${door} empties the evidence quotes`,
    );
  }
});
