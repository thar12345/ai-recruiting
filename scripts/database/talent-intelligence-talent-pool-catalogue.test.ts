import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test, { before } from "node:test";

import {
  findTalentIntelligencePolicySetting,
  talentPoolClosedReasons,
  talentPoolEndedBy,
  talentPoolEndedReasonLists,
  talentPoolEntryKinds,
  talentPoolEntryStatuses,
  talentPoolFurthestStages,
  talentPoolListMaximum,
  talentPoolListMemberOutcomes,
  talentPoolListOutcomes,
  talentPoolLocationTextMaximum,
  talentPoolMatchDoorMaximum,
  talentPoolMatchExclusions,
  talentPoolMatchFreshness,
  talentPoolMatchMemberOutcomes,
  talentPoolMatchOutcomes,
  talentPoolMatchScanCeiling,
  talentPoolNotEnteredCodes,
  talentPoolRefreshOutcomes,
  talentPoolRefreshPageMaximum,
  talentPoolRoleClosedStates,
  talentPoolRuleVersion,
  talentPoolSourcedFoundPaths,
  talentPoolTimingChips,
  triageNotInterestedChips,
} from "@provena/domain";

/**
 * PRO-769. The talent pool's vocabularies and bounds are written in the domain package and as literals in the
 * migration: the kinds, the furthest stages in rank order, the ways an entry ended, the statuses, the closing
 * reasons, the codes of why a unit has no entry, the timing chips, the ways a person must have been found, the
 * outcome record's lists an ended reason may come from, the freshness words, the six exclusions a match counts,
 * the outcomes of each door, the sizes a door accepts, the states in which an archived Role ends a candidacy,
 * and the three policy settings. Nothing generates one from the other, so this test reads the migration and
 * fails when a literal differs from the domain value. It also fails when a match could carry a key that names
 * a client, a Role title or a person.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

let sql = "";

before(async () => {
  const name = (await readdir(migrationsUrl))
    .filter((entry) => entry.endsWith("_talent_intelligence_talent_pool.sql"))
    .sort()
    .at(-1);
  assert.ok(name, "the talent pool migration exists");
  sql = await readFile(new URL(name, migrationsUrl), "utf8");
});

/** The body of a function, from its `create function` to its closing `$function$;`. */
function functionBody(name: string): string {
  const start = sql.search(
    new RegExp(`create function private\\.${name}\\(`, "u"),
  );
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

/** The text of one named table constraint, up to the next constraint or the end of the table. */
function constraintText(name: string): string {
  const start = sql.indexOf(`constraint ${name} check`);
  assert.notEqual(start, -1, `${name} is declared`);
  const next = sql.slice(start + 1).search(/\n {2}constraint |\n\);/u);
  return sql.slice(start, start + 1 + next);
}

const quotedWords = (text: string): string[] =>
  [...text.matchAll(/'([a-z_]+)'/gu)].map((match) => match[1]!);
const sorted = (words: readonly string[]): string[] => [...words].sort();

/** The words of the `Outcomes: ...` sentence of a function's comment. */
function commentedOutcomes(signature: string): string[] {
  const comment = sql.slice(
    sql.indexOf(`comment on function private.${signature} is`),
  );
  const start = comment.indexOf("Outcomes: ") + 10;
  assert.ok(start > 10, `${signature} names its outcomes`);
  const sentence = comment.slice(start, comment.indexOf(".'", start));
  return sentence.split(", ").map((word) => word.replace(/ \(.*$/u, ""));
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

test("the entry vocabularies equal the migration's table checks", () => {
  assert.deepEqual(
    quotedWords(constraintText("talent_pool_entries_kind_check")),
    [...talentPoolEntryKinds],
  );
  assert.deepEqual(
    quotedWords(constraintText("talent_pool_entries_stage_check")),
    [...talentPoolFurthestStages],
  );
  assert.deepEqual(
    quotedWords(constraintText("talent_pool_entries_ended_by_check")),
    [...talentPoolEndedBy],
  );
  assert.deepEqual(
    quotedWords(constraintText("talent_pool_entries_status_check")),
    [...talentPoolEntryStatuses],
  );
  assert.deepEqual(
    quotedWords(constraintText("talent_pool_entries_reason_list_check")),
    [...talentPoolEndedReasonLists],
  );
  assert.deepEqual(
    quotedWords(constraintText("talent_pool_entries_closed_check")).filter(
      (word) => word !== "closed",
    ),
    [...talentPoolClosedReasons],
  );
  assert.match(
    constraintText("talent_pool_entries_rule_version_check"),
    new RegExp(`rule_version = ${String(talentPoolRuleVersion)}\\)`, "u"),
  );
});

test("the furthest stage order is the helper's order", () => {
  const body = functionBody("talent_pool_furthest_stage");
  const stages = [...body.matchAll(/then '([a-z_]+)'|else '([a-z_]+)'/gu)].map(
    (match) => match[1] ?? match[2]!,
  );
  assert.deepEqual(stages, [...talentPoolFurthestStages].reverse());
  assert.equal(
    sql.match(/array\['cpl_approved', 'sent_to_client'[^\]]*\]/gu)?.length,
    3,
    "the three orderings that rank a stage (the scan, the best entry and the match) hold the same list",
  );
  for (const list of sql.match(
    /array\['cpl_approved', 'sent_to_client'[^\]]*\]/gu,
  )!) {
    assert.deepEqual(quotedWords(list), [...talentPoolFurthestStages]);
  }
});

test("the entry decision uses the domain's chips, found paths, states and codes", () => {
  const body = functionBody("decide_talent_pool_entry");
  assert.deepEqual(quotedWords(/codes <@ array\[([^\]]*)\]/u.exec(body)![1]!), [
    ...talentPoolTimingChips,
  ]);
  for (const chip of talentPoolTimingChips) {
    assert.ok(
      (triageNotInterestedChips as readonly string[]).includes(chip),
      `${chip} is a not-interested chip`,
    );
  }
  assert.deepEqual(
    quotedWords(/p_found_path not in \(([^)]*)\)/u.exec(body)![1]!),
    [...talentPoolSourcedFoundPaths],
  );
  assert.deepEqual(
    quotedWords(
      /p_candidacy_state in \('client_passed'([^)]*)\) then/u.exec(body)![0],
    ),
    talentPoolEndedBy.filter(
      (word) => word !== "role_closed" && word !== "not_now_reply",
    ),
  );
  const closedStates =
    /p_candidacy_state in \(\s*'cpl_approved'([^)]*)\)/u.exec(body)!;
  assert.deepEqual(quotedWords(closedStates[0]), [
    ...talentPoolRoleClosedStates,
  ]);
  const codes = [
    ...body.matchAll(/null::text, null::text, '([a-z_]+)'::text/gu),
  ].map((match) => match[1]!);
  assert.deepEqual(sorted(codes), sorted(talentPoolNotEnteredCodes));
});

test("the match read counts the domain's exclusions and freshness words", () => {
  const body = functionBody("role_pool_matches_json");
  const exclusions = [
    ...body.matchAll(
      /then '(suppressed|alreadyInRole|worksAtClient|recentlyContacted|beforeRevisit|notFound)'/gu,
    ),
  ].map((match) => match[1]!);
  assert.deepEqual(exclusions, [...talentPoolMatchExclusions]);
  const counted = [
    ...body.matchAll(/'([A-Za-z]+)', pg_catalog\.count\(\*\) filter/gu),
  ].map((match) => match[1]!);
  assert.deepEqual(counted, [...talentPoolMatchExclusions]);
  const freshness = [
    ...body.matchAll(/then '(refresh_pending|stale)'|else '(fresh)'/gu),
  ].map((match) => match[1] ?? match[2]!);
  assert.deepEqual(sorted(freshness), sorted(talentPoolMatchFreshness));
});

test("each door's outcomes and sizes are the domain's", () => {
  assert.deepEqual(commentedOutcomes("refresh_talent_pool_entries(integer)"), [
    ...talentPoolRefreshOutcomes,
  ]);
  assert.deepEqual(commentedOutcomes("load_role_pool_matches(uuid, integer)"), [
    ...talentPoolMatchOutcomes,
  ]);
  assert.deepEqual(
    commentedOutcomes(
      "load_role_pool_matches_for_member(uuid, uuid, uuid, integer)",
    ),
    [...talentPoolMatchMemberOutcomes],
  );
  assert.deepEqual(
    commentedOutcomes("load_talent_pool(text, text, uuid, uuid, integer)"),
    [...talentPoolListOutcomes],
  );
  assert.deepEqual(
    commentedOutcomes(
      "load_talent_pool_for_member(uuid, uuid, text, text, uuid, uuid, integer)",
    ),
    [...talentPoolListMemberOutcomes],
  );
  assert.match(
    functionBody("refresh_talent_pool_entries"),
    new RegExp(
      `p_limit not between 1 and ${String(talentPoolRefreshPageMaximum)}`,
      "u",
    ),
  );
  assert.match(
    functionBody("role_pool_matches_json"),
    new RegExp(
      `p_limit not between 1 and ${String(talentPoolMatchDoorMaximum)}`,
      "u",
    ),
  );
  assert.match(
    functionBody("talent_pool_page_json"),
    new RegExp(
      `p_limit not between 1 and ${String(talentPoolListMaximum)}`,
      "u",
    ),
  );
  assert.match(
    functionBody("role_pool_matches_json"),
    new RegExp(
      `'location'\\), ${String(talentPoolLocationTextMaximum)}\\)`,
      "u",
    ),
  );
});

test("the seniority fit is within one level on the ladder", () => {
  const body = functionBody("talent_pool_seniority_fits");
  assert.match(
    body,
    /p_person_min\)\s*<= private\.talent_role_seniority_rank\(p_role_max\) \+ 1/u,
  );
  assert.match(
    body,
    /p_person_max\)\s*>= private\.talent_role_seniority_rank\(p_role_min\) - 1/u,
  );
  assert.match(body, /false\)/u, "an unknown level is false, never null");
});

test("the three policy settings are the domain's, in the limits table and on the columns", () => {
  const rows = [
    ...sql.matchAll(
      /\((5[4-6]), '(talent_pool_[a-z_]+)', 'integer', (\d+), (\d+)\)/gu,
    ),
  ].map((match) => ({
    key: match[2]!,
    maximum: Number(match[4]),
    minimum: Number(match[3]),
    ordinal: Number(match[1]),
  }));
  assert.deepEqual(
    rows.map((row) => row.ordinal),
    [54, 55, 56],
  );
  for (const row of rows) {
    const setting = findTalentIntelligencePolicySetting(row.key);
    assert.ok(setting, `${row.key} is a domain setting`);
    assert.equal(row.minimum, setting.minimum);
    assert.equal(row.maximum, setting.maximum);
    const column = new RegExp(
      `add column ${row.key} smallint not null default (\\d+)`,
      "u",
    ).exec(sql);
    assert.ok(column, `${row.key} is a column`);
    assert.equal(Number(column[1]), setting.default);
    assert.equal(setting.ticket, "PRO-769");
  }
  const checks = [
    ...sql.matchAll(
      /check \(\s*(talent_pool_[a-z_]+) between (\d+) and (\d+)\)/gu,
    ),
  ];
  assert.equal(checks.length, 3);
  for (const check of checks) {
    const setting = findTalentIntelligencePolicySetting(check[1]!)!;
    assert.ok(
      Number(check[2]) <= setting.minimum,
      `${check[1]} check is wide enough below`,
    );
    assert.ok(
      Number(check[3]) >= setting.maximum,
      `${check[1]} check is wide enough above`,
    );
  }
});

test("no match names a client, a Role title or a person", () => {
  const forbidden = new Set([
    "companyId",
    "originCompanyId",
    "companyName",
    "clientName",
    "clientId",
    "roleTitle",
    "title",
    "fullName",
    "name",
    "email",
    "phone",
    "linkedinUrl",
    "profile",
  ]);
  const keys = builtKeys(functionBody("role_pool_matches_json"));
  for (const key of keys) {
    assert.ok(!forbidden.has(key), `a match must not carry ${key}`);
  }
  assert.ok(
    keys.includes("originRoleId"),
    "a match names the origin Role only for the Role's own client",
  );
  assert.match(
    functionBody("role_pool_matches_json"),
    /'originRoleId', case when shown\.own_client then shown\.origin_role_id end/u,
  );
  const entryKeys = builtKeys(functionBody("talent_pool_entry_json"));
  assert.ok(
    entryKeys.includes("originCompanyId"),
    "the list shows the origin client to Members and the worker",
  );
  for (const key of entryKeys) {
    assert.ok(!["fullName", "name", "email", "title"].includes(key));
  }
});

test("the match read scans the domain's ceiling of people and runs each check once for a person", () => {
  const body = functionBody("role_pool_matches_json");
  assert.match(
    body,
    new RegExp(
      `scan_ceiling constant integer := ${String(talentPoolMatchScanCeiling)};`,
      "u",
    ),
  );
  assert.match(body, /scan_row\.scan_place <= scan_ceiling/u);
  assert.match(body, /'truncatedCount'/u);
  assert.equal(
    body.match(/private\.talent_pool_person_barred_reason\(/gu)?.length,
    1,
    "the barring checks run once for each scanned person",
  );
  assert.equal(
    body.match(/private\.person_profile_fresh_at\(/gu)?.length,
    1,
    "freshness is computed once for each person",
  );
  assert.doesNotMatch(
    body,
    /talent_pool_entry_is_live/u,
    "the read does not repeat the barring checks for each entry",
  );
  const scanned = body.indexOf("scanned_people as materialized");
  assert.ok(
    scanned > body.indexOf("shape_people") &&
      scanned < body.indexOf("usable_people as materialized") &&
      body.indexOf("usable_people as materialized") <
        body.indexOf("candidate_entries as"),
    "people are narrowed and capped before any other table is read",
  );
});

test("an entry's ids are plain columns with no foreign key", () => {
  const start = sql.indexOf("create table app.talent_pool_entries (");
  const table = sql.slice(start, sql.indexOf("\n);", start));
  assert.notEqual(start, -1);
  assert.doesNotMatch(table, /foreign key|references /u);
  assert.match(
    sql,
    /constraint_row\.contype = 'f'\s+and \(constraint_row\.conrelid = 'app\.talent_pool_entries'/u,
    "the migration refuses to finish with one",
  );
});

test("the migration calls no function that writes a candidacy, a message or an outbox row", () => {
  for (const name of [
    "refresh_talent_pool_entries",
    "role_pool_matches_json",
    "talent_pool_page_json",
  ]) {
    const body = functionBody(name);
    assert.doesNotMatch(
      body,
      /\b(insert into|update|delete from)\s+app\.(candidacies|messages|outbox_events|autonomous_sourcing_results)/u,
    );
  }
});
