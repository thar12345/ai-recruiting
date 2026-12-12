import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  roleTalentSampleErrorCodes,
  roleTalentStudyAnswers,
  roleTalentStudyAttemptMaximum,
  roleTalentStudyBeginOutcomes,
  roleTalentStudyClaimOutcomes,
  roleTalentStudyCompanyNameMaximum,
  roleTalentStudyCompaniesCandidateMaximum,
  roleTalentStudyCompaniesOutcomes,
  roleTalentStudyCompleteOutcomes,
  roleTalentStudyComparisonMaximum,
  roleTalentStudyEndCodes,
  roleTalentStudyEndOutcomes,
  roleTalentStudyFeederFloor,
  roleTalentStudyFeederMaximum,
  roleTalentStudyIndustryKeyLengthMaximum,
  roleTalentStudyIndustryKeysMaximum,
  roleTalentStudyIndustrySources,
  roleTalentStudyInterruptMinutes,
  roleTalentStudyLoadOutcomes,
  roleTalentStudyMemberLoadOutcomes,
  roleTalentStudyMemberRequestOutcomes,
  roleTalentStudyMonthsMaximum,
  roleTalentStudyNamedMaximum,
  roleTalentStudyPacingEndpoint,
  roleTalentStudyPacingPerMinute,
  roleTalentStudyPeersOutcomes,
  roleTalentStudyRequestOutcomes,
  roleTalentStudyRequestReasons,
  roleTalentStudyReservationKeyPrefix,
  roleTalentStudyResultCodes,
  roleTalentStudySampleMaximum,
  roleTalentStudySizeBases,
  roleTalentStudyStatuses,
  roleTalentStudyTitleMaximum,
  roleTalentStudyWalkLimitMaximum,
  roleTalentStudyWalkOutcomes,
} from "@provena/domain";

/**
 * PRO-760. The role study doors' vocabularies and bounds are written in the domain package and as literals
 * in the role study migration: every door's outcomes, the study table's statuses, reasons, result codes,
 * size bases and industry sources, the codes the end door accepts, the answers and error codes the complete
 * door accepts, the comparison, feeder, title and sample maxima, the window of the walk, the interruption
 * window, the attempts, the pacing and the reservation key. Nothing generates one from the other, so this
 * test reads the migration and fails when a literal differs from the domain value. It also fails when a
 * door or a helper could return a key that names a person.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function studyMigration(): Promise<string> {
  const name = (await readdir(migrationsUrl))
    .filter((entry) =>
      entry.endsWith("_talent_intelligence_role_talent_studies.sql"),
    )
    .sort()
    .at(-1);
  assert.ok(name, "the role study migration exists");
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

const doors = [
  {
    expected: roleTalentStudyMemberRequestOutcomes,
    name: "request_role_talent_study_for_member",
    signature:
      "request_role_talent_study_for_member(uuid, uuid, uuid, text, text, uuid)",
  },
  {
    expected: roleTalentStudyMemberLoadOutcomes,
    name: "load_role_talent_study_for_member",
    signature: "load_role_talent_study_for_member(uuid, uuid, uuid)",
  },
  {
    expected: roleTalentStudyRequestOutcomes,
    name: "request_role_talent_study",
    signature: "request_role_talent_study(uuid, text, text, uuid)",
  },
  {
    expected: roleTalentStudyWalkOutcomes,
    name: "walk_role_talent_study_roles",
    signature: "walk_role_talent_study_roles(integer)",
  },
  {
    expected: roleTalentStudyClaimOutcomes,
    name: "claim_role_talent_study",
    signature: "claim_role_talent_study(uuid, uuid[])",
  },
  {
    expected: roleTalentStudyCompaniesOutcomes,
    name: "read_role_talent_study_companies",
    signature: "read_role_talent_study_companies(uuid, text, text[])",
  },
  {
    expected: roleTalentStudyBeginOutcomes,
    name: "begin_role_talent_study",
    signature: "begin_role_talent_study(uuid, text, jsonb, text, text, text)",
  },
  {
    expected: roleTalentStudyEndOutcomes,
    name: "end_role_talent_study",
    signature: "end_role_talent_study(uuid, text)",
  },
  {
    expected: roleTalentStudyCompleteOutcomes,
    name: "complete_role_talent_study",
    signature:
      "complete_role_talent_study(uuid, text, bigint, bigint, text, jsonb)",
  },
  {
    expected: roleTalentStudyPeersOutcomes,
    name: "read_role_talent_study_feeder_peers",
    signature: "read_role_talent_study_feeder_peers(uuid, integer)",
  },
  {
    expected: roleTalentStudyLoadOutcomes,
    name: "load_role_talent_study",
    signature: "load_role_talent_study(uuid)",
  },
] as const;

test("the outcomes each door names are the domain's", async () => {
  const sql = await studyMigration();
  for (const door of doors) {
    assert.deepEqual(
      commentedOutcomes(sql, door.signature),
      [...door.expected],
      `${door.signature} names its outcomes`,
    );
  }
});

test("each door answers every outcome the domain names, itself or through the queue helper", async () => {
  const sql = await studyMigration();
  const queue = functionBody(sql, "queue_role_talent_study");
  for (const door of doors) {
    const body = functionBody(sql, door.name);
    const answers = door.name.startsWith("request_role_talent_study")
      ? `${body}\n${queue}`
      : body;
    for (const outcome of door.expected) {
      assert.ok(
        answers.includes(`'${outcome}'`),
        `${door.name} answers ${outcome}`,
      );
    }
  }
});

test("the study table's statuses, reasons, result codes, size bases and industry sources are the domain's", async () => {
  const sql = await studyMigration();
  for (const [name, expected] of [
    ["status", roleTalentStudyStatuses],
    ["reason", roleTalentStudyRequestReasons],
    ["result_code", roleTalentStudyResultCodes],
    ["size_basis", roleTalentStudySizeBases],
    ["industry_source", roleTalentStudyIndustrySources],
  ] as const) {
    const list = new RegExp(
      `constraint role_talent_studies_${name}_check check \\(\\s*[a-z_]+ in \\(([^)]*)\\)\\)`,
      "u",
    ).exec(sql);
    assert.ok(list, `${name} is checked against a list`);
    assert.deepEqual(
      sorted(quotedWords(list[1]!)),
      sorted(expected),
      `${name} is the domain's`,
    );
  }
});

test("the end door accepts the codes the domain names and the complete door the answers and error codes it names", async () => {
  const sql = await studyMigration();
  const end = functionBody(sql, "end_role_talent_study");
  const endList = /p_result_code not in \(([^)]*)\)/u.exec(end);
  assert.ok(endList, "the end door lists its codes");
  assert.deepEqual(quotedWords(endList[1]!), [...roleTalentStudyEndCodes]);

  const complete = functionBody(sql, "complete_role_talent_study");
  const answerList = /p_answer not in \(([^)]*)\)/u.exec(complete);
  assert.ok(answerList, "the complete door lists its answers");
  assert.deepEqual(quotedWords(answerList[1]!), [...roleTalentStudyAnswers]);
  const errorLists = [
    ...complete.matchAll(/p_error_code not in \(([^)]*)\)/gu),
  ];
  assert.equal(errorLists.length, 2, "failed answers and not_sent are listed");
  for (const list of errorLists) {
    assert.deepEqual(
      quotedWords(list[1]!),
      [...roleTalentSampleErrorCodes],
      "the error codes are the domain's, in its order",
    );
  }
});

test("the bounds, windows and keys of the doors are the domain's", async () => {
  const sql = await studyMigration();
  const table = (name: string) => {
    const match = new RegExp(
      `constraint ${name} check \\(([\\s\\S]*?)\\),\\n  constraint`,
      "u",
    ).exec(sql);
    assert.ok(match, `${name} is declared`);
    return match[1]!;
  };
  const number = (text: string, pattern: RegExp, label: string) => {
    const match = pattern.exec(text);
    assert.ok(match, `${label} is written`);
    return Number(match[1]);
  };

  assert.equal(
    number(
      table("role_talent_studies_comparison_check"),
      /cardinality\(comparison_market_company_ids\) between 1 and (\d+)/u,
      "the comparison maximum",
    ),
    roleTalentStudyComparisonMaximum,
  );
  assert.equal(
    number(
      table("role_talent_studies_sample_limit_check"),
      /sample_limit between 1 and (\d+)/u,
      "the sample limit",
    ),
    roleTalentStudySampleMaximum,
  );
  assert.equal(
    number(
      table("role_talent_studies_counts_check"),
      /sample_size between 0 and (\d+)/u,
      "the sample size",
    ),
    roleTalentStudySampleMaximum,
  );
  assert.equal(
    number(
      table("role_talent_studies_attempts_check"),
      /attempts between 0 and (\d+)/u,
      "the attempts",
    ),
    roleTalentStudyAttemptMaximum,
  );
  assert.equal(
    number(
      table("role_talent_studies_tenure_check"),
      /median_role_tenure_months between 0 and (\d+)/u,
      "the months",
    ),
    roleTalentStudyMonthsMaximum,
  );
  assert.equal(
    number(
      table("role_talent_study_feeders_rank_check"),
      /rank between 1 and (\d+)/u,
      "the feeder maximum",
    ),
    roleTalentStudyFeederMaximum,
  );
  assert.equal(
    number(
      table("role_talent_study_feeders_name_check"),
      /company_name\) between 1 and (\d+)/u,
      "the company name length",
    ),
    roleTalentStudyCompanyNameMaximum,
  );
  assert.equal(
    number(
      table("role_title_families_ordinal_check"),
      /ordinal between 1 and (\d+)/u,
      "the title maximum",
    ),
    roleTalentStudyTitleMaximum,
  );
  for (const name of [
    "role_title_families_normalized_check",
    "role_title_families_title_check",
  ]) {
    assert.equal(
      number(table(name), /char_length\([a-z_]+\) between 1 and (\d+)/u, name),
      roleTalentStudyTitleMaximum,
    );
  }

  assert.equal(
    number(
      table("role_talent_study_feeders_people_check"),
      /people_count >= (\d+)/u,
      "the feeder floor of the table",
    ),
    roleTalentStudyFeederFloor,
  );
  assert.equal(
    number(
      functionBody(sql, "role_talent_study_result_is_valid"),
      /item -> 'peopleCount', (\d+), 500, false\)\s+or not private\.role_talent_study_int_in\(item -> 'shareBp'/u,
      "the feeder floor of the complete door",
    ),
    roleTalentStudyFeederFloor,
  );
  const companyJson = functionBody(sql, "role_talent_study_company_json");
  assert.equal(
    number(
      companyJson,
      /char_length\(key_row\.key\) <= (\d+)/u,
      "the industry key length",
    ),
    roleTalentStudyIndustryKeyLengthMaximum,
  );
  assert.equal(
    number(companyJson, /limit (\d+)/u, "the industry key count"),
    roleTalentStudyIndustryKeysMaximum,
  );

  const walk = functionBody(sql, "walk_role_talent_study_roles");
  assert.equal(
    number(walk, /p_scan_limit not between 1 and (\d+)/u, "the walk window"),
    roleTalentStudyWalkLimitMaximum,
  );
  const claim = functionBody(sql, "claim_role_talent_study");
  assert.equal(
    number(
      claim,
      /cardinality\(p_excluded\) > ([1-9]\d+)/u,
      "the excluded maximum",
    ),
    roleTalentStudyFeederMaximum,
    "a claim excludes as many studies as a study has feeders at most, one number for the id lists",
  );
  const companies = functionBody(sql, "read_role_talent_study_companies");
  assert.equal(
    number(
      companies,
      /cardinality\(p_named_texts\) > ([1-9]\d+)/u,
      "the named maximum",
    ),
    roleTalentStudyNamedMaximum,
  );
  assert.equal(
    number(
      companies,
      /btrim\(text_row.value\)\) not between 1 and (\d+)/u,
      "the named text length",
    ),
    roleTalentStudyCompanyNameMaximum,
  );
  assert.equal(
    number(
      companies,
      /cardinality\(candidate_ids\) > (\d+)/u,
      "the candidate maximum",
    ),
    roleTalentStudyCompaniesCandidateMaximum,
  );
  const begin = functionBody(sql, "begin_role_talent_study");
  assert.equal(
    number(
      begin,
      /jsonb_array_length\(p_comparison -> 'marketCompanyIds'\) not between 1 and (\d+)/u,
      "the comparison maximum at begin",
    ),
    roleTalentStudyComparisonMaximum,
  );
  const pacing =
    /admit_crust_token_rate\([^,]+, '([a-z]+)', (\d+), true\)/u.exec(begin);
  assert.ok(pacing, "begin paces the call");
  assert.equal(pacing[1], roleTalentStudyPacingEndpoint);
  assert.equal(Number(pacing[2]), roleTalentStudyPacingPerMinute);
  assert.ok(
    begin.includes(`'${roleTalentStudyReservationKeyPrefix}' ||`),
    "the reservation key starts with the domain's prefix",
  );
  assert.equal(
    number(
      functionBody(sql, "role_talent_study_settle_interrupted"),
      /make_interval\(mins => (\d+)\)/u,
      "the interruption window",
    ),
    roleTalentStudyInterruptMinutes,
  );
});

test("no door or helper builds a key that names a person", async () => {
  const sql = await studyMigration();
  const forbidden = new Set([
    "name",
    "fullName",
    "linkedin",
    "linkedinUrl",
    "profileUrl",
    "personId",
    "headline",
  ]);
  const names = [...sql.matchAll(/create function private\.([a-z_]+)\(/gu)].map(
    (match) => match[1]!,
  );
  assert.ok(names.length >= 21, "every function of the migration is read");
  for (const name of names) {
    for (const key of builtKeys(functionBody(sql, name))) {
      assert.ok(!forbidden.has(key), `${name} builds ${key}`);
    }
  }
});
