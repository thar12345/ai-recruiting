import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  buildPersonCareerFacts,
  careerDatePrecisions,
  careerFactsBuildStatuses,
  careerFactsClaimActions,
  careerFactsClaimLimitMaximum,
  careerFactsClaimOutcomes,
  careerFactsClaimScanLimitMaximum,
  careerFactsClaimReasons,
  careerFactsDeleteOutcomes,
  careerFactsExaCompanyIdMaximum,
  careerFactsJobsPerSourceMaximum,
  careerFactsMonthsMaximum,
  careerFactsProviders,
  careerFactsRelinkLimitMaximum,
  careerFactsRelinkOutcomes,
  careerFactsStintMaximum,
  careerFactsTextMaximum,
  careerFactsUnlinkedGroupLimitMaximum,
  careerFactsUnlinkedMinimumPeopleMaximum,
  careerFactsWalkAdvanceOutcomes,
  careerFactsWalkReadOutcomes,
  careerFactsWalks,
  careerFactsWriteOutcomes,
  careerFactsYearMaximum,
  careerHistoryClaimKeys,
  careerSeniorityValues,
  careerStintLinkKinds,
  careerStintLinkStatuses,
  careerStintSources,
  type CareerHistoryInput,
} from "@provena/domain";

/**
 * PRO-759. The career facts vocabulary is written in the domain package and as literals in the talent
 * intelligence career facts migration: the providers, sources, link statuses and kinds, seniority levels,
 * date precisions and build statuses the tables hold, the reasons and actions a claim names, what every
 * door answers, the bounds of a payload and the keys of the history the claim projects and of the facts
 * the write door checks. Nothing generates one from the other, so this test reads the migration and fails
 * when a literal differs from the domain value.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function careerFactsMigration(): Promise<string> {
  const name = (await readdir(migrationsUrl))
    .filter((entry) => entry.endsWith("_talent_intelligence_career_facts.sql"))
    .sort()
    .at(-1);
  assert.ok(name, "the career facts migration exists");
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

/** The keys a JSON object literal names at the start of a line: `'key', value`. */
function lineKeys(text: string): string[] {
  return Array.from(text.matchAll(/^\s+'([A-Za-z]+)', /gmu), (m) => m[1]!);
}

/** The words of a `array['a', 'b']` literal that a `name constant text[] := array[...]` declares. */
function arrayLiteral(body: string, name: string): string[] {
  const at = body.indexOf(`${name} constant text[] := array[`);
  assert.notEqual(at, -1, `${name} is declared`);
  const open = body.indexOf("array[", at) + "array".length;
  return Array.from(
    body.slice(open + 1, body.indexOf("]", open)).matchAll(/'([A-Za-z]+)'/gu),
    (match) => match[1]!,
  );
}

const sorted = (values: Iterable<string>) => [...values].sort();
const unique = (values: Iterable<string>) => sorted(new Set(values));

test("the tables hold the domain's providers, sources, statuses, kinds and precisions", async () => {
  const sql = await careerFactsMigration();
  const facts = tableBody(sql, "person_career_facts");
  const stints = tableBody(sql, "person_employment_stints");
  assert.deepEqual(wordsAfter(facts, "person_career_facts_provider_check"), [
    ...careerFactsProviders,
  ]);
  assert.deepEqual(
    wordsAfter(stints, "person_employment_stints_provider_check"),
    [...careerFactsProviders],
  );
  assert.deepEqual(wordsAfter(facts, "person_career_facts_status_check"), [
    ...careerFactsBuildStatuses,
  ]);
  assert.deepEqual(
    wordsAfter(stints, "person_employment_stints_source_check"),
    [...careerStintSources],
  );
  assert.deepEqual(wordsAfter(stints, "person_employment_stints_link_check"), [
    ...careerStintLinkStatuses,
  ]);
  const linkCheck = stints.slice(
    stints.indexOf("person_employment_stints_link_check"),
  );
  assert.deepEqual(
    wordsAfter(
      linkCheck.slice(linkCheck.indexOf("link_kind is null or")),
      "link_kind in",
    ),
    [...careerStintLinkKinds],
  );
  assert.deepEqual(
    wordsAfter(
      functionBody(sql, "person_career_month_is_valid"),
      "p_precision in",
    ),
    [...careerDatePrecisions],
  );
  assert.deepEqual(
    wordsAfter(
      functionBody(sql, "person_employment_seniority_is_known"),
      "p_seniority in",
    ),
    [...careerSeniorityValues],
  );
});

test("the claim names the domain's reasons and actions", async () => {
  const body = functionBody(
    await careerFactsMigration(),
    "claim_people_for_career_facts",
  );
  const words = (text: string) =>
    Array.from(
      text.matchAll(/(?:then|else) '([a-z_]+)'/gu),
      (match) => match[1]!,
    );
  const reasonEnd = body.indexOf("as reason");
  const reasonStart = body.lastIndexOf("case", reasonEnd);
  assert.notEqual(reasonEnd, -1);
  assert.deepEqual(
    unique(words(body.slice(reasonStart, reasonEnd))),
    sorted(careerFactsClaimReasons),
  );
  const actionEnd = body.indexOf("as action");
  const actionStart = body.lastIndexOf("case", actionEnd);
  assert.notEqual(actionEnd, -1);
  assert.deepEqual(
    unique(words(body.slice(actionStart, actionEnd))),
    sorted(careerFactsClaimActions),
  );
});

test("every door answers the domain's outcomes and says so in its comment", async () => {
  const sql = await careerFactsMigration();
  const doors = [
    [
      "claim_people_for_career_facts",
      "private.claim_people_for_career_facts(integer, integer, integer, date, uuid)",
      careerFactsClaimOutcomes,
    ],
    [
      "write_person_career_facts",
      "private.write_person_career_facts(uuid, uuid, integer, date, jsonb)",
      careerFactsWriteOutcomes,
    ],
    [
      "delete_person_career_facts",
      "private.delete_person_career_facts(uuid)",
      careerFactsDeleteOutcomes,
    ],
    [
      "relink_person_employment_stints",
      "private.relink_person_employment_stints(integer, uuid)",
      careerFactsRelinkOutcomes,
    ],
    [
      "read_career_facts_walk",
      "private.read_career_facts_walk(text)",
      careerFactsWalkReadOutcomes,
    ],
    [
      "advance_career_facts_walk",
      "private.advance_career_facts_walk(text, uuid, uuid)",
      careerFactsWalkAdvanceOutcomes,
    ],
  ] as const;
  for (const [name, signature, outcomes] of doors) {
    assert.deepEqual(
      unique(returnedWords(functionBody(sql, name))),
      sorted(outcomes),
      `${name} answers exactly its outcomes`,
    );
    assert.deepEqual(
      sorted(closedOutcomes(sql, signature)),
      sorted(outcomes),
      `${name} says so`,
    );
  }
});

test("the doors' bounds are the domain's", async () => {
  const sql = await careerFactsMigration();
  const claim = functionBody(sql, "claim_people_for_career_facts");
  assert.match(
    claim,
    new RegExp(
      `p_limit not between 1 and ${String(careerFactsClaimLimitMaximum)}`,
      "u",
    ),
  );
  assert.match(
    claim,
    new RegExp(
      `p_scan_limit not between 1 and ${String(careerFactsClaimScanLimitMaximum)}`,
      "u",
    ),
  );
  // The claim reads its people through a window of at most the scan limit, after the cursor, and the
  // cursor condition is a plain range of the key: a null cursor is the smallest uuid, never `is null or`.
  assert.match(claim, /scan_window as materialized/u);
  assert.match(
    claim,
    /person_row\.id > coalesce\(p_after, '00000000-0000-0000-0000-000000000000'::uuid\)/u,
  );
  assert.match(claim, /limit p_scan_limit/u);
  assert.doesNotMatch(claim, /p_after is null/u);
  // The relink takes its window of stints by primary key first, and reads an identifier only inside it.
  const relink = functionBody(sql, "relink_person_employment_stints");
  assert.equal(relink.match(/limit p_limit/gu)?.length, 1);
  // The signature and the one cursor condition.
  assert.equal(relink.match(/\bp_after\b/gu)?.length, 2);
  assert.match(
    relink,
    /from app\.person_employment_stints as window_row\s+where window_row\.id > coalesce\(p_after, '00000000-0000-0000-0000-000000000000'::uuid\)\s+order by window_row\.id\s+limit p_limit/u,
  );
  assert.doesNotMatch(relink, /p_after is null/u);
  assert.ok(
    relink.indexOf("stint_window as materialized") <
      relink.indexOf("app.market_company_identifiers"),
    "the window is taken before an identifier is read",
  );
  assert.match(relink, /for update of stint_row skip locked/u);
  assert.match(
    functionBody(sql, "relink_person_employment_stints"),
    new RegExp(
      `p_limit not between 1 and ${String(careerFactsRelinkLimitMaximum)}`,
      "u",
    ),
  );
  const unlinked = functionBody(sql, "read_unlinked_employer_counts");
  assert.match(
    unlinked,
    new RegExp(
      `p_limit between 1 and ${String(careerFactsUnlinkedGroupLimitMaximum)}`,
      "u",
    ),
  );
  assert.match(
    unlinked,
    new RegExp(
      `p_minimum_people between 1 and ${String(careerFactsUnlinkedMinimumPeopleMaximum)}`,
      "u",
    ),
  );
  assert.match(
    functionBody(sql, "career_history_entries"),
    new RegExp(`limit ${String(careerFactsJobsPerSourceMaximum + 1)}`, "u"),
  );
  const validator = functionBody(sql, "person_career_facts_payload_is_valid");
  assert.match(
    validator,
    new RegExp(`stint_total > ${String(careerFactsStintMaximum)}`, "u"),
  );
  assert.match(
    validator,
    new RegExp(
      `'monthsAtCurrentEmployer', 0, ${String(careerFactsMonthsMaximum)}`,
      "u",
    ),
  );
  assert.match(
    validator,
    new RegExp(
      `'providerCompanyId', ${String(careerFactsExaCompanyIdMaximum)}`,
      "u",
    ),
  );
  assert.match(
    validator,
    new RegExp(`'title', ${String(careerFactsTextMaximum)}`, "u"),
  );
  const facts = tableBody(sql, "person_career_facts");
  assert.match(
    facts,
    new RegExp(
      `months_at_current_employer between 0 and ${String(careerFactsMonthsMaximum)}`,
      "u",
    ),
  );
  assert.match(
    functionBody(sql, "person_career_month_is_valid"),
    new RegExp(`date '${String(careerFactsYearMaximum)}-12-01'`, "u"),
  );
  const stints = tableBody(sql, "person_employment_stints");
  assert.match(
    stints,
    new RegExp(
      `char_length\\(provider_company_id\\) between 1 and ${String(careerFactsExaCompanyIdMaximum)}`,
      "u",
    ),
  );
  assert.match(
    stints,
    new RegExp(
      `char_length\\(title\\) between 1 and ${String(careerFactsTextMaximum)}`,
      "u",
    ),
  );
});

test("the walk table and both walk doors name the domain's walks", async () => {
  const sql = await careerFactsMigration();
  assert.deepEqual(
    wordsAfter(
      tableBody(sql, "career_facts_walks"),
      "career_facts_walks_walk_check",
    ),
    [...careerFactsWalks],
  );
  for (const name of ["read_career_facts_walk", "advance_career_facts_walk"]) {
    assert.deepEqual(
      wordsAfter(functionBody(sql, name), "p_walk not in"),
      [...careerFactsWalks],
      `${name} knows the same walks`,
    );
  }
  // A cursor only moves forward, from the cursor a step started at.
  const advance = functionBody(sql, "advance_career_facts_walk");
  assert.match(advance, /p_to <= p_from/u);
  assert.match(advance, /walk_row\.after_id is not distinct from p_from/u);
});

test("the claim projects exactly the keys the reader reads", async () => {
  const sql = await careerFactsMigration();
  const history = functionBody(sql, "career_history_of_snapshot");
  assert.deepEqual(
    unique(lineKeys(history)),
    unique([
      ...careerHistoryClaimKeys.history,
      ...careerHistoryClaimKeys.evidence,
    ]),
  );
  const entries = functionBody(sql, "career_history_entries");
  assert.deepEqual(
    unique(lineKeys(entries)),
    unique([...careerHistoryClaimKeys.entry, "precision", "value"]),
  );
});

test("the write door checks exactly the keys the builder writes", async () => {
  const sql = await careerFactsMigration();
  const validator = functionBody(sql, "person_career_facts_payload_is_valid");
  const input: CareerHistoryInput = {
    jobs: [
      {
        employerDomain: "acme.example",
        employerName: "Acme",
        endDate: null,
        providerCompanyId: "1001",
        source: "current",
        sourceIndex: 0,
        startDate: { precision: "month", value: "2023-01" },
        title: "Staff Engineer",
      },
    ],
    provider: "crust",
    schemaVersion: 4,
    truncated: false,
  };
  const draft = buildPersonCareerFacts(input, "2026-11-01");
  assert.deepEqual(
    unique(arrayLiteral(validator, "stint_keys")),
    unique(Object.keys(draft.stints[0]!)),
  );
  const factsKeysAt = validator.indexOf(
    "career_facts_json_keys_are(p_facts, array[",
  );
  assert.notEqual(factsKeysAt, -1);
  const open = validator.indexOf("[", factsKeysAt);
  assert.deepEqual(
    unique(
      Array.from(
        validator
          .slice(open + 1, validator.indexOf("]", open))
          .matchAll(/'([A-Za-z]+)'/gu),
        (match) => match[1]!,
      ),
    ),
    unique(Object.keys(draft)),
  );
});

test("neither table has a column for a name, school, location, text or link", async () => {
  const sql = await careerFactsMigration();
  for (const table of ["person_career_facts", "person_employment_stints"]) {
    const columns = Array.from(
      tableBody(sql, table).matchAll(/^ {2}([a-z_]+) [a-z]/gmu),
      (match) => match[1]!,
    ).filter((name) => !name.startsWith("constraint"));
    assert.ok(columns.length > 10, `${table} lists its columns`);
    for (const column of columns) {
      if (column === "employer_name") continue;
      assert.doesNotMatch(
        column,
        /name|school|education|location|text|link_url|url|email|phone|headline|photo/u,
        `${table}.${column} is not a personal data column`,
      );
    }
  }
});
