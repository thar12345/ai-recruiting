import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  personProfileRefreshBeginOutcomes,
  personProfileRefreshClaimExcludedMaximum,
  personProfileRefreshClaimLimitMaximum,
  personProfileRefreshClaimOutcomes,
  personProfileRefreshErrorCodes,
  personProfileRefreshHistoryOutcomes,
  personProfileRefreshIdempotencyKeyMaximum,
  personProfileRefreshInterruptAfterMinutes,
  personProfileRefreshLoadOutcomes,
  personProfileRefreshMaximumAttempts,
  personProfileRefreshNotRefreshableReasons,
  personProfileRefreshOutcomes,
  personProfileRefreshPacingPerMinute,
  personProfileRefreshPendingExpiryDays,
  personProfileRefreshQueueLimitMaximum,
  personProfileRefreshQueueOutcomes,
  personProfileRefreshRecordOutcomes,
  personProfileRefreshRequestedFor,
  personProfileRefreshRequestOutcomes,
  personProfileRefreshReservationKeyPrefix,
  personProfileRefreshResultCodes,
  personProfileRefreshStatuses,
} from "@provena/domain";

/**
 * PRO-765. The profile refresh doors' vocabularies and bounds are written in the domain package and as
 * literals in the profile refresh migration: every door's outcomes, the table's statuses, outcomes, result
 * codes and origins, the reasons a person cannot be refreshed, the error codes the record door accepts, the
 * most a claim returns and excludes, the queue limit, the expiry, the interruption window, the attempts,
 * the pacing and the reservation key. Nothing generates one from the other, so this test reads the
 * migration and fails when a literal differs from the domain value. It also fails when the record door's
 * copy of the sourcing persist door's statements drifts from the original, or when a claim, a queue answer
 * or an event could name a person's name, URL, title or profile.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);
const persistMigration =
  "20261104233200_check_suppression_once_per_persist_chunk.sql";

async function refreshMigration(): Promise<string> {
  const name = (await readdir(migrationsUrl))
    .filter((entry) =>
      entry.endsWith("_talent_intelligence_profile_refresh.sql"),
    )
    .sort()
    .at(-1);
  assert.ok(name, "the profile refresh migration exists");
  return readFile(new URL(name, migrationsUrl), "utf8");
}

/** The body of a function, from its `create function` to its closing `$function$;`. */
function functionBody(sql: string, name: string): string {
  const start = sql.search(
    new RegExp(`create function private\\.${name}\\(`, "u"),
  );
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

/** The words of the `Outcomes: ...` sentence of a function's comment, without the notes in brackets. */
function commentedOutcomes(sql: string, signature: string): string[] {
  const comment = sql.slice(
    sql.indexOf(`comment on function private.${signature} is`),
  );
  const start = comment.indexOf("Outcomes: ") + 10;
  assert.ok(start > 10, `${signature} names its outcomes`);
  return comment
    .slice(start, comment.indexOf(".'", start))
    .replace(/\s*\([^)]*\)/gu, "")
    .split(", ");
}

/** The quoted words of a parenthesised list. */
function quotedWords(list: string): string[] {
  return [...list.matchAll(/'([a-z_]+)'/gu)].map((match) => match[1]!);
}

/** The first argument of each pair in every `jsonb_build_object(...)` call of a body. */
function builtKeys(body: string): string[] {
  const keys: string[] = [];
  const call = "pg_catalog.jsonb_build_object(";
  let from = 0;
  for (;;) {
    const at = body.indexOf(call, from);
    if (at === -1) return keys;
    let depth = 1;
    let index = at + call.length;
    let quoted = false;
    const arguments_: string[] = [];
    let current = "";
    for (; depth > 0; index += 1) {
      const character = body[index]!;
      if (character === "'") quoted = !quoted;
      if (!quoted) {
        if (character === "(") depth += 1;
        if (character === ")") depth -= 1;
        if (character === "," && depth === 1) {
          arguments_.push(current.trim());
          current = "";
          continue;
        }
      }
      if (depth > 0) current += character;
    }
    arguments_.push(current.trim());
    for (let position = 0; position < arguments_.length; position += 2) {
      const literal = /^'([A-Za-z_]+)'$/u.exec(arguments_[position]!);
      assert.ok(literal, `a built key is a literal: ${arguments_[position]}`);
      keys.push(literal[1]!);
    }
    from = at + call.length;
  }
}

function sorted(words: readonly string[]): string[] {
  return [...words].sort();
}

test("the outcomes each door answers and names are the domain's", async () => {
  const sql = await refreshMigration();
  const memberRequest = [...personProfileRefreshRequestOutcomes];
  const doors = [
    {
      expected: memberRequest,
      signature:
        "request_person_profile_refresh(uuid, uuid, uuid, uuid, text, uuid)",
    },
    {
      expected: memberRequest.filter((word) => word !== "actor_forbidden"),
      signature:
        "request_person_profile_refresh_for_pool_match(uuid, uuid, text, uuid)",
    },
    {
      expected: [...personProfileRefreshLoadOutcomes],
      signature: "load_person_profile_refreshes(uuid, uuid, uuid)",
    },
    {
      expected: [...personProfileRefreshQueueOutcomes],
      signature: "queue_ready_pool_profile_refreshes(integer, uuid)",
    },
    {
      expected: [...personProfileRefreshClaimOutcomes],
      signature: "claim_person_profile_refreshes(integer, uuid[])",
    },
    {
      expected: [...personProfileRefreshBeginOutcomes],
      signature: "begin_person_profile_refresh(uuid)",
    },
    {
      expected: [...personProfileRefreshHistoryOutcomes],
      signature: "read_profile_career_history(text, integer, jsonb)",
    },
    {
      expected: [...personProfileRefreshRecordOutcomes],
      signature:
        "record_person_profile_refresh(uuid, text, bigint, bigint, text, jsonb, jsonb)",
    },
  ] as const;
  for (const door of doors) {
    assert.deepEqual(
      commentedOutcomes(sql, door.signature),
      door.expected,
      `${door.signature} names its outcomes`,
    );
  }
});

test("the doors that answer an outcome themselves answer each one the domain names", async () => {
  const sql = await refreshMigration();
  const doors = [
    ["claim_person_profile_refreshes", personProfileRefreshClaimOutcomes],
    ["begin_person_profile_refresh", personProfileRefreshBeginOutcomes],
    ["queue_ready_pool_profile_refreshes", personProfileRefreshQueueOutcomes],
    ["record_person_profile_refresh", personProfileRefreshRecordOutcomes],
    ["read_profile_career_history", personProfileRefreshHistoryOutcomes],
    ["load_person_profile_refreshes", personProfileRefreshLoadOutcomes],
  ] as const;
  for (const [name, expected] of doors) {
    const body = functionBody(sql, name);
    for (const outcome of expected) {
      assert.ok(body.includes(`'${outcome}'`), `${name} answers ${outcome}`);
    }
  }
});

test("the table's origins, statuses, outcomes and result codes are the domain's", async () => {
  const sql = await refreshMigration();
  for (const [column, expected] of [
    ["requested_for", personProfileRefreshRequestedFor],
    ["status", personProfileRefreshStatuses],
    ["outcome", personProfileRefreshOutcomes],
    ["result_code", personProfileRefreshResultCodes],
  ] as const) {
    const list = new RegExp(
      `constraint person_profile_refreshes_${column}_check check \\(\\s*${column} in \\(([^)]*)\\)\\)`,
      "u",
    ).exec(sql);
    assert.ok(list, `${column} is checked against a list`);
    assert.deepEqual(
      sorted(quotedWords(list[1]!)),
      sorted(expected),
      `${column} is the domain's`,
    );
  }
});

test("the reasons a person cannot be refreshed are the domain's", async () => {
  const body = functionBody(
    await refreshMigration(),
    "person_profile_refresh_refreshability",
  );
  assert.deepEqual(
    [...body.matchAll(/return '([a-z_]+)';/gu)].map((match) => match[1]),
    [...personProfileRefreshNotRefreshableReasons],
  );
});

test("the error codes the record door accepts are the domain's", async () => {
  const body = functionBody(
    await refreshMigration(),
    "person_profile_refresh_error_code_is_known",
  );
  const list = /p_code in \(([^)]*)\)/u.exec(body);
  assert.ok(list, "the codes are listed");
  assert.deepEqual(quotedWords(list[1]!), [...personProfileRefreshErrorCodes]);
});

test("the bounds, windows and keys of the doors are the domain's", async () => {
  const sql = await refreshMigration();
  const claim = functionBody(sql, "claim_person_profile_refreshes");
  const queue = functionBody(sql, "queue_ready_pool_profile_refreshes");
  const interrupt = functionBody(
    sql,
    "interrupt_stale_person_profile_refreshes",
  );
  const begin = functionBody(sql, "begin_person_profile_refresh");
  const record = functionBody(sql, "record_person_profile_refresh");
  const request = functionBody(sql, "request_person_profile_refresh");
  const pool = functionBody(
    sql,
    "request_person_profile_refresh_for_pool_match",
  );
  assert.equal(
    Number(/p_limit not between 1 and (\d+)/u.exec(claim)?.[1]),
    personProfileRefreshClaimLimitMaximum,
  );
  assert.equal(
    Number(/cardinality\(p_excluded\) > ([1-9]\d+)/u.exec(claim)?.[1]),
    personProfileRefreshClaimExcludedMaximum,
  );
  assert.equal(
    Number(/limit ([1-9]\d+)\s+for update skip locked/u.exec(claim)?.[1]),
    personProfileRefreshClaimExcludedMaximum,
    "a claim expires no more requests than it excludes keys",
  );
  assert.equal(
    Number(/p_limit not between 1 and (\d+)/u.exec(queue)?.[1]),
    personProfileRefreshQueueLimitMaximum,
  );
  assert.equal(
    Number(/make_interval\(days => (\d+)\)/u.exec(claim)?.[1]),
    personProfileRefreshPendingExpiryDays,
  );
  assert.equal(
    Number(/make_interval\(mins => (\d+)\)/u.exec(interrupt)?.[1]),
    personProfileRefreshInterruptAfterMinutes,
  );
  assert.equal(
    Number(/attempts < (\d+)/u.exec(record)?.[1]),
    personProfileRefreshMaximumAttempts,
  );
  assert.equal(
    Number(
      /constraint person_profile_refreshes_attempts_check check \(attempts between 0 and (\d+)\)/u.exec(
        sql,
      )?.[1],
    ),
    personProfileRefreshMaximumAttempts,
  );
  assert.equal(
    Number(
      /admit_crust_token_rate\([^,]+, 'profile', (\d+), true\)/u.exec(
        begin,
      )?.[1],
    ),
    personProfileRefreshPacingPerMinute,
  );
  assert.ok(
    begin.includes(`'${personProfileRefreshReservationKeyPrefix}' ||`),
    "the reservation key starts with the domain's prefix",
  );
  assert.equal(
    Number(
      /char_length\(p_idempotency_key\) not between 1 and (\d+)/u.exec(
        request,
      )?.[1],
    ),
    personProfileRefreshIdempotencyKeyMaximum,
  );
  assert.equal(
    Number(
      /char_length\(p_idempotency_key\) not between 1 and (\d+)/u.exec(
        pool,
      )?.[1],
    ),
    personProfileRefreshIdempotencyKeyMaximum,
  );
});

test("the claim reads each origin in the domain's priority order, each through its own index scan", async () => {
  const claim = functionBody(
    await refreshMigration(),
    "claim_person_profile_refreshes",
  );
  assert.deepEqual(
    [
      ...claim.matchAll(
        /refresh_row\.status = 'pending' and refresh_row\.requested_for = '([a-z_]+)'/gu,
      ),
    ].map((match) => match[1]),
    [...personProfileRefreshRequestedFor],
  );
  assert.ok(
    !/order by case/iu.test(claim),
    "no sort over a CASE expression that no index serves",
  );
});

test("the queue's walk is bounded by a window of candidacies by id and keeps its place", async () => {
  const sql = await refreshMigration();
  const queue = functionBody(sql, "queue_ready_pool_profile_refreshes");
  assert.match(queue, /candidacy_row\.id > window_start/u);
  assert.match(queue, /limit cursor_record\.window_size/u);
  assert.match(queue, /update app\.person_profile_refresh_queue_cursor/u);
  assert.ok(
    !/limit 2000/u.test(queue),
    "the window is the cursor row's, not a literal ahead of the filters",
  );
});

/** A block of statements with its whitespace collapsed, so indentation never decides parity. */
function normalised(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

/** The text of the persist door from a start anchor to the end of an end anchor, found after a position. */
function slice(
  text: string,
  start: string,
  end: string,
  after: number,
): { block: string; end: number } {
  const from = text.indexOf(start, after);
  assert.notEqual(from, -1, `the persist door has ${start}`);
  const to = text.indexOf(end, from);
  assert.notEqual(to, -1, `the persist door has ${end}`);
  return { block: text.slice(from, to + end.length), end: to + end.length };
}

test("the record door copies the persist door's identity, snapshot and person statements", async () => {
  const sql = await refreshMigration();
  const original = normalised(
    await readFile(new URL(persistMigration, migrationsUrl), "utf8"),
  );
  const lookups = slice(
    original,
    "provider_identifier := null;",
    "and identifier_row.normalized_value = linkedin_normalized_value for update; end if;",
    0,
  );
  const inserts = slice(
    original,
    "if provider_person_id_value is not null and provider_identifier.id is null then",
    "and primary_row.kind = 'linkedin_url' and primary_row.is_primary ), observed_at_value, observed_at_value ); end if;",
    lookups.end,
  );
  const snapshot = slice(
    original,
    "external_profile_id_value := coalesce(",
    "and snapshot_row.content_checksum = checksum_value;",
    inserts.end,
  );
  const person = slice(
    original,
    "update app.people as person_row",
    "and current_snapshot.observed_at <= observed_at_value ) );",
    snapshot.end,
  );
  const expected = new Map([
    ["identifier lookups", lookups.block],
    ["identifier inserts", inserts.block],
    ["snapshot", snapshot.block],
    ["person update", person.block],
  ]);
  const copies = [
    ...sql.matchAll(
      /-- persist-parity:begin ([a-z ]+) \(private\.persist_sourcing_run_chunk_bound\)\n([\s\S]*?)-- persist-parity:end \1\n/gu,
    ),
  ];
  assert.deepEqual(
    copies.map((match) => match[1]),
    ["identifier lookups", "snapshot", "identifier inserts", "person update"],
    "the record door marks each copied block once, in the order it runs them",
  );
  for (const [, name, block] of copies) {
    assert.equal(
      normalised(block!),
      expected.get(name!),
      `the ${name} block is the persist door's`,
    );
  }
});

test("no claim, queue answer or event names a person, a URL, a title or a profile", async () => {
  const sql = await refreshMigration();
  const forbidden = /name|url|title|profile/iu;
  const allowed = new Map([
    ["claim_person_profile_refreshes", ["refreshId", "requestedFor"]],
    [
      "queue_person_profile_refresh",
      [
        "schemaVersion",
        "correlationId",
        "causationId",
        "outboxEventId",
        "companyId",
        "roleId",
        "candidacyId",
        "recordId",
      ],
    ],
    ["queue_ready_pool_profile_refreshes", []],
  ]);
  for (const [name, keys] of allowed) {
    const built = builtKeys(functionBody(sql, name));
    assert.ok(
      built.length > 0 || name === "queue_ready_pool_profile_refreshes",
      `${name} builds an object`,
    );
    for (const key of built) {
      assert.ok(keys.includes(key), `${name} builds ${key}`);
      assert.ok(!forbidden.test(key), `${key} names no person or profile`);
    }
  }
});
