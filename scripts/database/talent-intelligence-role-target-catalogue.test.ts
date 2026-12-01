import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  marketOpennessStates,
  outcomeStatsKindBases,
  outcomeStatsScopes,
  roleTargetAutoRequestReasons,
  roleTargetCandidatesOutcomes,
  roleTargetEntryMaximum,
  roleTargetExclusionCountKeys,
  roleTargetFeederCandidateMaximum,
  roleTargetMemberReadOutcomes,
  roleTargetMemberRequestOutcomes,
  roleTargetNamedMaximum,
  roleTargetParts,
  roleTargetPolicyKeys,
  roleTargetPublishOutcomes,
  roleTargetReadOutcomes,
  roleTargetReasonTemplates,
  roleTargetRequestOutcomes,
  roleTargetRequestReasons,
  roleTargetRequestStaleMinutes,
  roleTargetSettleOutcomes,
  roleTargetSources,
  roleTargetStageVerdicts,
  roleTargetStateOutcomes,
  roleTargetThinReasons,
  roleTargetWalkAdvanceOutcomes,
  roleTargetWatchOutcomes,
} from "@provena/domain";

/**
 * PRO-762. The target ranking's vocabularies and bounds are written in the domain package and as literals in
 * the migration: the request reasons, the outcomes of every door, the parts, sources, reason templates, thin
 * reasons, openness states, stage verdicts, outcome scopes, the keys of the exclusion counts and of the
 * settings the doors read, and the sixty-minute window, the entry, named and feeder maxima and the key
 * length. Nothing generates one from the other, so this test reads the migration and fails when a literal
 * differs from the domain value. It also fails when a door could return a key that names a person or a
 * domain, and when the migration writes a sourcing table: the list is read by a later ticket, never fed
 * into sourcing here.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function targetMigration(): Promise<string> {
  const name = (await readdir(migrationsUrl))
    .filter((entry) =>
      entry.endsWith("_talent_intelligence_role_target_recommendations.sql"),
    )
    .sort()
    .at(-1);
  assert.ok(name, "the role target migration exists");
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

/** The quoted words of a parenthesised or bracketed list. */
function quotedWords(list: string): string[] {
  return [...list.matchAll(/'([A-Za-z_]+)'/gu)].map((match) => match[1]!);
}

/** The quoted words of the first list that follows a marker. */
function listAfter(sql: string, marker: string): string[] {
  const at = sql.indexOf(marker);
  assert.notEqual(at, -1, `${marker} is present`);
  const open =
    sql.slice(at + marker.length).search(/[([]/u) + at + marker.length;
  const close = sql.indexOf(sql[open] === "(" ? ")" : "]", open);
  return quotedWords(sql.slice(open, close));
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

/** The column names a function's `returns table (...)` gives. */
function returnedColumns(body: string): string[] {
  const match = /returns table \(([^)]*)\)/u.exec(body);
  if (match === null) return [];
  return match[1]!.split(",").map((column) => column.trim().split(/\s+/u)[0]!);
}

function sorted(words: readonly string[]): string[] {
  return [...words].sort();
}

const doors = [
  {
    expected: roleTargetRequestOutcomes,
    name: "request_role_target_ranking",
    signature: "request_role_target_ranking(uuid, text, text, uuid)",
  },
  {
    expected: roleTargetWatchOutcomes,
    name: "walk_role_target_ranking_roles",
    signature: "walk_role_target_ranking_roles(integer)",
  },
  {
    expected: roleTargetWalkAdvanceOutcomes,
    name: "advance_role_target_ranking_walk",
    signature: "advance_role_target_ranking_walk(uuid, uuid, integer, boolean)",
  },
  {
    expected: roleTargetStateOutcomes,
    name: "load_role_target_ranking_state",
    signature: "load_role_target_ranking_state(uuid)",
  },
  {
    expected: roleTargetCandidatesOutcomes,
    name: "read_role_target_candidates",
    signature: "read_role_target_candidates(uuid, text[], jsonb, text)",
  },
  {
    expected: roleTargetPublishOutcomes,
    name: "publish_role_target_recommendations",
    signature:
      "publish_role_target_recommendations(uuid, uuid[], text, uuid, jsonb, uuid, integer)",
  },
  {
    expected: roleTargetReadOutcomes,
    name: "load_role_target_recommendations",
    signature: "load_role_target_recommendations(uuid)",
  },
  {
    expected: roleTargetReadOutcomes,
    name: "load_role_target_recommendation_changes",
    signature: "load_role_target_recommendation_changes(uuid)",
  },
  {
    expected: roleTargetMemberRequestOutcomes,
    name: "request_role_target_ranking_for_member",
    signature:
      "request_role_target_ranking_for_member(uuid, uuid, uuid, text, uuid)",
  },
  {
    expected: roleTargetMemberReadOutcomes,
    name: "load_role_target_recommendations_for_member",
    signature: "load_role_target_recommendations_for_member(uuid, uuid, uuid)",
  },
  {
    expected: roleTargetMemberReadOutcomes,
    name: "load_role_target_recommendation_changes_for_member",
    signature:
      "load_role_target_recommendation_changes_for_member(uuid, uuid, uuid)",
  },
] as const;

test("each door's commented outcomes are the domain's", async () => {
  const sql = await targetMigration();
  for (const door of doors) {
    assert.deepEqual(
      sorted(commentedOutcomes(sql, door.signature)),
      sorted(door.expected),
      door.name,
    );
  }
});

test("the request table's reasons and settle outcomes are the domain's", async () => {
  const sql = await targetMigration();
  assert.deepEqual(
    listAfter(
      sql,
      "role_target_ranking_requests_reason_check check (\n    reason in",
    ),
    [...roleTargetRequestReasons],
  );
  assert.deepEqual(
    listAfter(sql, "settled_outcome is null\n    or settled_outcome in"),
    [...roleTargetSettleOutcomes],
  );
  assert.deepEqual(
    listAfter(sql, "(retrigger_reason is null or retrigger_reason in"),
    [...roleTargetRequestReasons],
  );
  assert.deepEqual(
    roleTargetAutoRequestReasons,
    roleTargetRequestReasons.filter((reason) => reason !== "member"),
  );
  assert.ok(
    functionBody(sql, "queue_role_target_ranking_request").includes("p_reason"),
  );
});

test("the set and entry tables' vocabularies are the domain's", async () => {
  const sql = await targetMigration();
  assert.deepEqual(listAfter(sql, "thin_reason is null or thin_reason in"), [
    ...roleTargetThinReasons,
  ]);
  assert.deepEqual(
    listAfter(sql, "outcome_scope is null or outcome_scope in"),
    [...outcomeStatsScopes],
  );
  assert.deepEqual(
    listAfter(sql, "outcome_kind_basis is null or outcome_kind_basis in"),
    [...outcomeStatsKindBases],
  );
  assert.deepEqual(listAfter(sql, "or openness_state in"), [
    ...marketOpennessStates,
  ]);
  assert.deepEqual(
    listAfter(sql, "stage_verdict is null or stage_verdict in"),
    [...roleTargetStageVerdicts],
  );
  const sourcesList = [...roleTargetSources];
  assert.equal(
    sql.split(`array['${sourcesList.join("', '")}']`).length - 1,
    2,
    "the sources are listed in the entry check and in the publish door",
  );
  const partsList = `array['${roleTargetParts.join("', '")}']`;
  assert.ok(
    sql.split(partsList).length - 1 >= 3,
    "the parts are listed in the checks and the publish door",
  );
});

test("the publish door maps each part to the domain's reason template", async () => {
  const sql = await targetMigration();
  const body = functionBody(sql, "role_target_set_problem");
  const pairs = [...body.matchAll(/when '([a-z_]+)' then '([a-z_]+)'/gu)].map(
    (match) => [match[1], match[2]],
  );
  assert.deepEqual(
    pairs.map(([, template]) => template),
    [...roleTargetReasonTemplates],
  );
  assert.deepEqual(
    pairs.map(([part]) => part),
    [...roleTargetParts],
  );
});

test("the exclusion counts are exactly the domain's keys, in its order", async () => {
  const sql = await targetMigration();
  assert.deepEqual(
    listAfter(sql, "private.role_talent_study_keys_are(p_value, array"),
    [...roleTargetExclusionCountKeys],
  );
});

test("the settings JSON carries the eleven domain keys and the three company settings the rank reads", async () => {
  const sql = await targetMigration();
  const keys = builtKeys(functionBody(sql, "role_target_settings_json"));
  assert.deepEqual(
    keys.filter((key) => key.startsWith("role_target_")),
    [...roleTargetPolicyKeys],
  );
  assert.deepEqual(
    keys.filter((key) => !key.startsWith("role_target_")),
    [
      "policyVersionId",
      "policyVersion",
      "company_as_of_headcount_tolerance_months",
      "company_early_joiner_headcount_under",
      "company_early_joiner_before_stage_rank",
    ],
  );
});

test("the literal bounds are the domain's", async () => {
  const sql = await targetMigration();
  const minutes = [...sql.matchAll(/make_interval\(mins => (\d+)\)/gu)].map(
    (match) => Number(match[1]),
  );
  assert.ok(minutes.length >= 3);
  assert.ok(minutes.every((value) => value === roleTargetRequestStaleMinutes));
  assert.equal(
    sql.split("entry_count between 0 and 500").length - 1,
    1,
    "a set holds up to the entry maximum",
  );
  assert.equal(roleTargetEntryMaximum, 500);
  assert.ok(sql.includes("entry_count > 500"));
  assert.ok(sql.includes("rank between 1 and 500"));
  assert.equal(roleTargetNamedMaximum, 50);
  assert.equal(roleTargetFeederCandidateMaximum, 100);
  assert.ok(
    sql.includes("pg_catalog.cardinality(p_ids) <= 500"),
    "the untracked provider ids are bounded by the entry maximum",
  );
  const keyLimits = sql.match(/p_idempotency_key\) not between 1 and 128/gu);
  assert.equal(keyLimits?.length, 2, "both request doors read 128 characters");
});

test("no door or helper returns a key that names a person or a domain", async () => {
  const sql = await targetMigration();
  const forbidden = new Set([
    "domain",
    "personId",
    "person_id",
    "fullName",
    "full_name",
    "profileUrl",
    "profile_url",
    "email",
  ]);
  const names = [
    ...sql.matchAll(/^create function private\.([a-z_]+)\(/gmu),
  ].map((match) => match[1]!);
  assert.ok(names.length >= 25);
  for (const name of names) {
    const body = functionBody(sql, name);
    for (const key of builtKeys(body)) {
      assert.ok(!forbidden.has(key), `${name} builds ${key}`);
    }
    for (const column of returnedColumns(body)) {
      assert.ok(!forbidden.has(column), `${name} returns ${column}`);
    }
  }
});

test("the migration never writes a sourcing table", async () => {
  const sql = await targetMigration();
  assert.equal(
    /\b(insert\s+into|update|delete\s+from)\s+app\.autonomous_sourcing/iu.test(
      sql,
    ),
    false,
  );
});
