import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  contextItemCallRefusalReasons,
  contextItemDailyByteCap,
  contextItemDailyItemCap,
  contextItemKinds,
  contextItemMaximumBytes,
  contextItemMaximumParts,
  contextItemMaximumSegments,
  contextItemPartMaximumCharacters,
  contextItemReceivingLifetimeHours,
  contextItemRefusalReasons,
  contextItemSegmentMaximumCharacters,
  contextItemSegmentModes,
  contextItemSourceGroups,
  contextItemStatuses,
  clientContextSourceGroups,
  provenaContextSourceGroups,
} from "@provena/domain";

/**
 * PRO-726. The context item vocabulary and limits are written in the domain package and as
 * literals in the context items migration. Nothing generates one from the other, so this test
 * reads the migration and fails when a literal differs from the domain value, which keeps
 * "one named constant" true across SQL and TypeScript.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

/** The newest migration whose text contains an anchor, read whole. */
async function newestMigrationWith(
  anchor: string,
  description: string,
): Promise<string> {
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

/** The migration that creates the item tables, the segmenter and the other helpers. */
function tablesMigration(): Promise<string> {
  return newestMigrationWith(
    "create table app.context_items (",
    "a migration creates the context item tables",
  );
}

/** The migration that holds the accept door's current definition. */
function doorMigration(): Promise<string> {
  return newestMigrationWith(
    "create function private.accept_context_item_part(",
    "a migration creates the accept door",
  );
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

/** The number a `name constant integer := 123;` declaration assigns. */
function declared(body: string, name: string): number {
  const match = new RegExp(`${name} constant integer := (\\d+);`, "u").exec(
    body,
  );
  assert.ok(match, `${name} is declared`);
  return Number(match[1]);
}

/** The `a` and `b` of the first `between a and b` after an anchor. */
function rangeAfter(text: string, anchor: string): [number, number] {
  const at = text.indexOf(anchor);
  assert.notEqual(at, -1, `${anchor} is present`);
  const match = /between (\d+) and (\d+)/u.exec(text.slice(at));
  assert.ok(match, `${anchor} has a range`);
  return [Number(match[1]), Number(match[2])];
}

test("an item has exactly the domain's kinds, groups, states and refusal reasons", async () => {
  const sql = await tablesMigration();
  const items = tableBody(sql, "context_items");
  assert.deepEqual(wordsAfter(items, "context_items_kind_check check ("), [
    ...contextItemKinds,
  ]);
  assert.deepEqual(
    wordsAfter(items, "context_items_source_group_check check ("),
    [...contextItemSourceGroups],
  );
  assert.deepEqual(wordsAfter(items, "context_items_status_check check ("), [
    ...contextItemStatuses,
  ]);
  assert.deepEqual(
    wordsAfter(
      items,
      "context_items_refusal_reason_check check (\n    refusal_reason is null or refusal_reason in (",
    ),
    [...contextItemRefusalReasons],
  );
  assert.deepEqual(
    wordsAfter(
      items,
      "(provenance = 'assistant_reported' and connection_id is not null and added_by_member_id is null\n      and source_group in (",
    ),
    [...clientContextSourceGroups],
  );
  assert.deepEqual(
    wordsAfter(
      items,
      "added_by_member_id is not null\n      and source_group in (",
    ),
    [...provenaContextSourceGroups],
  );
});

test("a refusal row has exactly the domain's reasons and the six client groups", async () => {
  const refusals = tableBody(await tablesMigration(), "context_item_refusals");
  assert.deepEqual(
    wordsAfter(
      refusals,
      "context_item_refusals_reason_check check (\n    reason in (",
    ),
    [...contextItemCallRefusalReasons],
  );
  assert.deepEqual(
    wordsAfter(
      refusals,
      "context_item_refusals_source_group_check check (\n    source_group in (",
    ),
    [...clientContextSourceGroups],
  );
});

test("the door accepts the domain's kinds and only the six client groups", async () => {
  const body = functionBody(await doorMigration(), "accept_context_item_part");
  assert.deepEqual(wordsInArray(body, "p_kind <> all (array["), [
    ...contextItemKinds,
  ]);
  assert.deepEqual(wordsInArray(body, "connector_groups constant text[] :="), [
    ...clientContextSourceGroups,
  ]);
});

test("the door splits by line exactly the kinds the domain maps to lines", async () => {
  const body = functionBody(await doorMigration(), "accept_context_item_part");
  const lineKinds = Object.entries(contextItemSegmentModes)
    .filter(([, mode]) => mode === "lines")
    .map(([kind]) => kind);
  assert.deepEqual(
    wordsInArray(body, "line_kinds constant text[] :=").sort(),
    lineKinds.sort(),
  );
  assert.ok(body.includes("then 'lines' else 'paragraphs' end"));
});

test("the door's constants are the domain's limits", async () => {
  const body = functionBody(await doorMigration(), "accept_context_item_part");
  assert.equal(
    declared(body, "part_max_characters"),
    contextItemPartMaximumCharacters,
  );
  assert.equal(declared(body, "item_max_bytes"), contextItemMaximumBytes);
  assert.equal(declared(body, "max_parts"), contextItemMaximumParts);
  assert.equal(declared(body, "max_segments"), contextItemMaximumSegments);
  assert.equal(declared(body, "daily_item_cap"), contextItemDailyItemCap);
  assert.equal(declared(body, "daily_byte_cap"), contextItemDailyByteCap);
  assert.ok(
    body.includes(
      `now_at + interval '${contextItemReceivingLifetimeHours} hours'`,
    ),
  );
});

test("the tables check the same limits the door enforces", async () => {
  const sql = await tablesMigration();
  const items = tableBody(sql, "context_items");
  assert.deepEqual(rangeAfter(items, "context_items_part_count_check"), [
    1,
    contextItemMaximumParts,
  ]);
  assert.deepEqual(rangeAfter(items, "context_items_byte_length_check"), [
    1,
    contextItemMaximumBytes,
  ]);
  assert.deepEqual(rangeAfter(items, "context_items_segment_count_check"), [
    1,
    contextItemMaximumSegments,
  ]);
  assert.ok(
    items.includes(
      `receiving_expires_at = received_at + interval '${contextItemReceivingLifetimeHours} hours'`,
    ),
  );
  const parts = tableBody(sql, "context_item_parts");
  assert.deepEqual(rangeAfter(parts, "context_item_parts_content_check"), [
    1,
    contextItemPartMaximumCharacters,
  ]);
  assert.deepEqual(rangeAfter(parts, "context_item_parts_index_check"), [
    1,
    contextItemMaximumParts,
  ]);
  assert.deepEqual(rangeAfter(parts, "context_item_parts_byte_length_check"), [
    1,
    contextItemPartMaximumCharacters * 4,
  ]);
  const segments = tableBody(sql, "context_item_segments");
  assert.deepEqual(rangeAfter(segments, "context_item_segments_text_check"), [
    1,
    contextItemSegmentMaximumCharacters,
  ]);
});

test("the segmenter cuts at the domain's segment length", async () => {
  const body = functionBody(
    await tablesMigration(),
    "segment_context_item_text",
  );
  const cuts = Array.from(body.matchAll(/\b(\d{4,6})(?:\.0)?\b/gu), (match) =>
    Number(match[1]),
  );
  assert.ok(cuts.length >= 3);
  assert.ok(
    cuts.every((cut) => cut === contextItemSegmentMaximumCharacters),
    "every cut length in the segmenter is the segment length",
  );
});

test("the door's comment lists exactly the outcomes its body returns", async () => {
  const sql = await doorMigration();
  const body = functionBody(sql, "accept_context_item_part");
  const returned = new Set(
    Array.from(body.matchAll(/'outcome', '([a-z_]+)'/gu), (match) => match[1]!),
  );
  const comment = sql.slice(
    sql.indexOf("comment on function private.accept_context_item_part("),
  );
  const start = comment.indexOf("Outcomes: ") + "Outcomes: ".length;
  const listed = comment.slice(start, comment.indexOf(".", start)).split(", ");
  assert.deepEqual([...returned].sort(), [...listed].sort());
  assert.deepEqual(
    [...returned].sort(),
    [
      "accepted",
      "duplicate",
      "idempotency_conflict",
      "invalid_request",
      "limit_reached",
      "not_found",
      "part_conflict",
      "received",
      "source_not_allowed",
      "too_large",
    ].sort(),
  );
});

test("the door's idempotency hash covers the ask and the Role reference", async () => {
  const body = functionBody(await doorMigration(), "accept_context_item_part");
  const hash = body.slice(
    body.indexOf("request_hash := "),
    body.indexOf("select stored.* into existing_record"),
  );
  assert.ok(hash.includes("'askId', p_ask_id"));
  assert.ok(hash.includes("'roleReference', p_role_reference"));
});
