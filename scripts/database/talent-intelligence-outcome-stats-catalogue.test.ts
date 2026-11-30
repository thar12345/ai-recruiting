import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test, { before } from "node:test";

import {
  outcomeClientPassReasonLists,
  outcomeCompanyQuestionMaximum,
  outcomeEmployerKeys,
  outcomeEventShapes,
  outcomeFunnelGroupMaximum,
  outcomeFunnelGroupings,
  outcomeFunnelStepRules,
  outcomeFunnelSteps,
  outcomeFunnelThisClientOnlyGroupings,
  outcomeReasonTopMaximum,
  outcomeRejectReasonLists,
  outcomeRoleBrainItemCode,
  outcomeRoleBrainItemCodePattern,
  outcomeSaidVersusDidGroups,
  outcomeSaidVersusDidSteps,
  outcomeSourceGroupKeys,
  outcomeStatsKindBases,
  outcomeStatsMemberReadOutcomes,
  outcomeStatsReadOutcomes,
  outcomeStatsScopes,
  roleBrainSeniorityLevels,
  talentRoleKindInputOutcomes,
  talentRoleKindPageMaximum,
  talentRoleKindRecordOutcomes,
} from "@provena/domain";

/**
 * PRO-768. The outcome stats doors' vocabularies, step rules and bounds are written in the domain package and
 * as literals in the migration: the scopes, the kind bases, the groupings and the two a pooled answer
 * refuses, the source group, employer and signal words, the nine steps and the stage and outcome each one
 * reads, the said-versus-did groups and steps, the groups and reasons a door returns at most, the companies it
 * accepts, the page of Roles a kind door reads, the ladder a kind is on and the word a Role Brain item code is
 * counted under. Nothing generates one from the other, so this test reads the migration and fails when a
 * literal differs from the domain value. It also fails when an answer could carry a key that names a person, a
 * client or a Role's title.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function readMigration(suffix: string): Promise<string> {
  const name = (await readdir(migrationsUrl))
    .filter((entry) => entry.endsWith(suffix))
    .sort()
    .at(-1);
  assert.ok(name, `the migration ${suffix} exists`);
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

/** The words of the `Outcomes: ...` sentence of a function's comment. */
function commentedOutcomes(sql: string, signature: string): string[] {
  const comment = sql.slice(
    sql.indexOf(`comment on function private.${signature} is`),
  );
  const start = comment.indexOf("Outcomes: ") + 10;
  assert.ok(start > 10, `${signature} names its outcomes`);
  return comment.slice(start, comment.indexOf(".'", start)).split(", ");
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

const sorted = (words: readonly string[]): string[] => [...words].sort();
const quotedWords = (text: string): string[] =>
  [...text.matchAll(/'([a-z_]+)'/gu)].map((match) => match[1]!);

/**
 * A predicate of the units helper over `counted.stage` and `counted.outcome`: equality, `in` lists, `and`,
 * `or` and brackets, evaluated for one (stage, outcome).
 */
function evaluatePredicate(
  predicate: string,
  row: Readonly<{ stage: string; outcome: string }>,
): boolean {
  const tokens = [
    ...predicate
      .replace(/counted\./gu, "")
      .matchAll(/'[a-z_]+'|\(|\)|,|=|[a-z_]+/gu),
  ].map((match) => match[0]);
  let position = 0;
  const peek = () => tokens[position];
  const take = () => tokens[position++]!;
  function value(): string {
    const token = take();
    if (token.startsWith("'")) return token.slice(1, -1);
    assert.ok(token === "stage" || token === "outcome", `field ${token}`);
    return row[token];
  }
  function atom(): boolean {
    if (peek() === "(") {
      take();
      const inner = disjunction();
      assert.equal(take(), ")");
      return inner;
    }
    const left = value();
    const operator = take();
    if (operator === "=") return left === value();
    assert.equal(operator, "in");
    assert.equal(take(), "(");
    const members = [value()];
    while (peek() === ",") {
      take();
      members.push(value());
    }
    assert.equal(take(), ")");
    return members.includes(left);
  }
  function conjunction(): boolean {
    let result = atom();
    while (peek() === "and") {
      take();
      const next = atom();
      result = result && next;
    }
    return result;
  }
  function disjunction(): boolean {
    let result = conjunction();
    while (peek() === "or") {
      take();
      const next = conjunction();
      result = result || next;
    }
    return result;
  }
  const result = disjunction();
  assert.equal(position, tokens.length, `all of ${predicate} was read`);
  return result;
}

let migration = "";
let eventsMigration = "";
let unitsBody = "";

before(async () => {
  migration = await readMigration("_talent_intelligence_outcome_stats.sql");
  eventsMigration = await readMigration(
    "_talent_intelligence_outcome_events.sql",
  );
  unitsBody = functionBody(migration, "outcome_stats_units");
});

test("the funnel steps in the steps builder are the domain's, in order", () => {
  const body = functionBody(migration, "outcome_stats_steps_json");
  const list = /array\[([^\]]+)\]/u.exec(body)?.[1];
  assert.ok(list, "the steps builder lists the steps");
  assert.deepEqual(quotedWords(list), [...outcomeFunnelSteps]);
});

test("the step flags of the units helper read exactly the stage and outcome of the domain's step rules", () => {
  const pairs = [
    ...new Map(
      outcomeEventShapes.map((shape) => [
        `${shape.stage}/${shape.outcome}`,
        { outcome: shape.outcome, stage: shape.stage },
      ]),
    ).values(),
  ];
  for (const step of outcomeFunnelSteps) {
    const predicate = new RegExp(
      `pg_catalog\\.bool_or\\((.+)\\) as ${step},\\n`,
      "u",
    ).exec(unitsBody)?.[1];
    assert.ok(predicate, `the units helper has a flag for ${step}`);
    for (const pair of pairs) {
      const expected = outcomeFunnelStepRules[step].alternatives.some(
        (alternative) =>
          alternative.stages.includes(pair.stage) &&
          (alternative.outcomes === null ||
            alternative.outcomes.includes(pair.outcome)),
      );
      assert.equal(
        evaluatePredicate(predicate, pair),
        expected,
        `${step} for ${pair.stage}/${pair.outcome}`,
      );
    }
  }
  // The mask has one bit for each step, in order.
  const mask = /step_mask[\s\S]*?\) as step_mask/u.exec(unitsBody)?.[0] ?? "";
  assert.deepEqual(
    [...mask.matchAll(/units\.([a-z_]+)::integer/gu)].map((match) => match[1]),
    [...outcomeFunnelSteps],
  );
});

test("each step's previous step is the one before it in the funnel", () => {
  outcomeFunnelSteps.forEach((step, index) => {
    assert.equal(
      outcomeFunnelStepRules[step].previous,
      index === 0 ? null : outcomeFunnelSteps[index - 1],
    );
  });
});

test("the doors accept the domain's scopes and groupings and refuse the two a pooled answer cannot give", () => {
  const funnel = functionBody(migration, "outcome_funnel_json");
  assert.deepEqual(
    quotedWords(/p_scope not in \(([^)]+)\)/u.exec(funnel)![1]!),
    [...outcomeStatsScopes],
  );
  assert.deepEqual(
    quotedWords(/p_grouping not in \(([^)]+)\)/u.exec(funnel)![1]!),
    [...outcomeFunnelGroupings],
  );
  assert.deepEqual(
    quotedWords(
      /p_scope = 'pooled' and p_grouping in \(([^)]+)\)/u.exec(funnel)![1]!,
    ),
    [...outcomeFunnelThisClientOnlyGroupings],
  );
  for (const name of ["company_outcomes_json", "reject_reasons_json"]) {
    assert.deepEqual(
      quotedWords(
        /p_scope not in \(([^)]+)\)/u.exec(functionBody(migration, name))![1]!,
      ),
      [...outcomeStatsScopes],
    );
  }
});

test("the kind bases, the source group, employer and signal words are the domain's", () => {
  const scope = functionBody(migration, "outcome_stats_role_scope");
  assert.deepEqual(
    sorted([
      ...new Set(quotedWords(scope).filter((word) => word.startsWith("role_"))),
    ]),
    sorted(outcomeStatsKindBases),
  );
  const sourceGroups =
    /case found_event\.found_path([\s\S]*?) as source_group_key/u.exec(
      unitsBody,
    )![1]!;
  assert.deepEqual(
    sorted([
      ...new Set([
        ...quotedWords(sourceGroups).filter(
          (word) => word !== "autonomous_search",
        ),
        // The four groups a search records come from the outcome record's own check.
        ...["mentioned", "member", "recommended", "market"],
      ]),
    ]),
    sorted(outcomeSourceGroupKeys),
  );
  const employers =
    /case when employer_event\.id is null([\s\S]*?) as employer_key/u.exec(
      unitsBody,
    )![1]!;
  assert.deepEqual(sorted(quotedWords(employers)), sorted(outcomeEmployerKeys));
  const funnel = functionBody(migration, "outcome_funnel_json");
  assert.ok(funnel.includes("'untracked'::text as signal_kind"));
  assert.ok(funnel.includes("select 'none'::text"));
});

test("the four source groups a search records are the outcome record's own", () => {
  const check = /found_source_group in \(([^)]+)\)/u.exec(eventsMigration)![1]!;
  assert.deepEqual(
    quotedWords(check),
    outcomeSourceGroupKeys.slice(0, 4).filter((word) => word !== "unknown"),
  );
});

test("the said-versus-did groups and steps are the domain's", () => {
  const body = functionBody(migration, "said_versus_did_json");
  assert.deepEqual(
    quotedWords(/from \(values (.+?)\) as group_row/u.exec(body)![1]!),
    [...outcomeSaidVersusDidGroups],
  );
  // Each shown step is a bit of the funnel's step mask and continues from the step shown before it, not from
  // the funnel's own previous step, which the question does not show.
  const shown = [
    ...body.matchAll(/\('([a-z_]+)', (\d+), (\d+), (null::integer|\d+)\)/gu),
  ].map((match) => ({
    previousBit: match[4] === "null::integer" ? null : Number(match[4]),
    step: match[1]!,
    stepBit: Number(match[3]),
  }));
  assert.deepEqual(
    shown.map((entry) => entry.step),
    [...outcomeSaidVersusDidSteps],
  );
  assert.deepEqual(
    shown.map((entry) => entry.stepBit),
    outcomeSaidVersusDidSteps.map((step) => outcomeFunnelSteps.indexOf(step)),
  );
  assert.deepEqual(
    shown.map((entry) => entry.previousBit),
    [null, ...shown.slice(0, -1).map((entry) => entry.stepBit)],
  );
  assert.ok(body.includes("unit_source.source_group_key = 'mentioned'"));
});

test("the reasons each side counts are the lists the outcome record keeps for a rejection and a pass", () => {
  const shapes = (stage: string, outcome: string) =>
    sorted([
      ...new Set(
        outcomeEventShapes
          .filter((shape) => shape.stage === stage && shape.outcome === outcome)
          .flatMap((shape) => shape.reasonLists)
          .filter((list): list is NonNullable<typeof list> => list !== null),
      ),
    ]);
  assert.deepEqual(
    shapes("cpl_reviewed", "rejected"),
    sorted(outcomeRejectReasonLists),
  );
  assert.deepEqual(
    shapes("client_decided", "passed"),
    sorted(outcomeClientPassReasonLists),
  );
  for (const list of [
    ...outcomeRejectReasonLists,
    ...outcomeClientPassReasonLists,
  ]) {
    assert.ok(
      eventsMigration.includes(`'${list}'`),
      `${list} is in the outcome record`,
    );
  }
  assert.ok(
    unitsBody.includes(
      "counted.stage = 'cpl_reviewed' and counted.outcome = 'rejected'",
    ),
  );
  assert.ok(
    unitsBody.includes(
      "counted.stage = 'client_decided' and counted.outcome = 'passed'",
    ),
  );
});

test("the bounds are the domain's", () => {
  const funnel = functionBody(migration, "outcome_funnel_json");
  assert.ok(funnel.includes(`ranked.place <= ${outcomeFunnelGroupMaximum}`));
  assert.ok(funnel.includes(`ranked.place > ${outcomeFunnelGroupMaximum}`));
  const reasons = functionBody(migration, "reject_reasons_json");
  assert.equal(
    reasons.split(`ranked.place <= ${outcomeReasonTopMaximum}`).length - 1,
    2,
  );
  assert.equal(
    reasons.split(`reason_total > ${outcomeReasonTopMaximum}`).length - 1,
    2,
  );
  assert.equal(
    reasons.split(`reason_total) - ${outcomeReasonTopMaximum}`).length - 1,
    2,
  );
  assert.ok(
    functionBody(migration, "company_outcomes_json").includes(
      `not between 1 and ${outcomeCompanyQuestionMaximum}`,
    ),
  );
  const kinds = functionBody(migration, "load_talent_role_kind_inputs");
  assert.ok(
    kinds.includes(`p_limit not between 1 and ${talentRoleKindPageMaximum}`),
  );
  // The walk spans runs: its place is a row, taken for update, and the window is by key before any join.
  assert.ok(kinds.includes("from app.talent_role_kind_cursors as cursor_row"));
  assert.ok(kinds.includes("for update skip locked"));
  assert.ok(
    kinds.includes(
      "role_row.id > coalesce(cursor_after, '00000000-0000-0000-0000-000000000000'::uuid)",
    ),
  );
  assert.ok(kinds.includes("update app.talent_role_kind_cursors"));
  const record = functionBody(migration, "record_talent_role_kinds");
  assert.ok(record.includes(`not between 1 and ${talentRoleKindPageMaximum}`));
});

test("every door names the outcomes the domain lists", () => {
  const loaders = [
    "load_outcome_funnel_for_role(uuid, text, text)",
    "load_company_outcomes_for_role(uuid, text, uuid[])",
    "load_reject_reasons_for_role(uuid, text)",
  ];
  for (const signature of loaders) {
    assert.deepEqual(commentedOutcomes(migration, signature), [
      ...outcomeStatsReadOutcomes,
    ]);
  }
  assert.deepEqual(
    commentedOutcomes(migration, "load_client_said_versus_did(uuid)"),
    outcomeStatsReadOutcomes.filter((word) => word !== "pooled_unavailable"),
  );
  for (const signature of [
    "load_outcome_funnel_for_role_for_member(uuid, uuid, uuid, text, text)",
    "load_company_outcomes_for_role_for_member(uuid, uuid, uuid, text, uuid[])",
    "load_reject_reasons_for_role_for_member(uuid, uuid, uuid, text)",
  ]) {
    assert.deepEqual(commentedOutcomes(migration, signature), [
      ...outcomeStatsMemberReadOutcomes,
    ]);
  }
  assert.deepEqual(
    commentedOutcomes(migration, "load_talent_role_kind_inputs(integer)"),
    [...talentRoleKindInputOutcomes],
  );
  assert.deepEqual(
    commentedOutcomes(migration, "record_talent_role_kinds(jsonb)"),
    [...talentRoleKindRecordOutcomes],
  );
  for (const [name, expected] of [
    ["outcome_funnel_json", outcomeStatsReadOutcomes],
    ["company_outcomes_json", outcomeStatsReadOutcomes],
    ["reject_reasons_json", outcomeStatsReadOutcomes],
    [
      "said_versus_did_json",
      outcomeStatsReadOutcomes.filter((word) => word !== "pooled_unavailable"),
    ],
    ["load_talent_role_kind_inputs", talentRoleKindInputOutcomes],
  ] as const) {
    const body = functionBody(migration, name);
    const returned = [...body.matchAll(/(?:select|then) '([a-z_]+)'::text/gu)]
      .map((match) => match[1]!)
      .filter((word) =>
        [
          "actor_forbidden",
          "busy",
          "invalid_request",
          "loaded",
          "pooled_unavailable",
          "recorded",
          "role_not_found",
        ].includes(word),
      );
    assert.deepEqual(sorted([...new Set(returned)]), sorted(expected), name);
  }
});

test("the ladder of a kind and the word of a Role Brain item code are the domain's", () => {
  const ladder = /array\[([^\]]+)\], p_level/u.exec(
    functionBody(migration, "talent_role_seniority_rank"),
  )![1]!;
  assert.deepEqual(quotedWords(ladder), [...roleBrainSeniorityLevels]);
  const group = functionBody(migration, "outcome_reason_code_group");
  const regex = /p_code ~ '([^']+)'/u.exec(group)![1]!;
  assert.equal(regex, outcomeRoleBrainItemCodePattern.source);
  assert.ok(group.includes(`then '${outcomeRoleBrainItemCode}'`));
});

test("no answer builds a key that names a person, a client or a title", () => {
  const builders = [
    "outcome_stats_header",
    "outcome_stats_steps_json",
    "outcome_funnel_json",
    "company_outcomes_json",
    "reject_reasons_json",
    "said_versus_did_json",
    "load_talent_role_kind_inputs",
  ];
  const keys = new Set(
    builders.flatMap((name) => builtKeys(functionBody(migration, name))),
  );
  assert.deepEqual(
    sorted([...keys]),
    sorted([
      "asOf",
      "clientPasses",
      "code",
      "companies",
      "count",
      "cplRejections",
      "employer",
      "functionCorrection",
      "functionKey",
      "group",
      "groups",
      "grouping",
      "header",
      "hiddenGroupCount",
      "hiddenReasonCount",
      "kindBasis",
      "marketCompanyId",
      "minimumSample",
      "named",
      "namedShareOfClientApproved",
      "namedShareOfCplApproved",
      "passedCount",
      "policyVersion",
      "rateBasisPoints",
      "reached",
      "reasonList",
      "reasons",
      "rejectedCount",
      "roleId",
      "roleTitle",
      "scope",
      "seniorityBand",
      "seniorityMax",
      "seniorityMin",
      "shareBasisPoints",
      "signalKind",
      "sourceGroup",
      "step",
      "steps",
      "targetName",
      "total",
      "totals",
      "unitCount",
      "windowMonths",
      "windowStart",
      "continued",
      "key",
    ]),
  );
  for (const key of keys) {
    assert.doesNotMatch(
      key,
      /^(person|clientId|clientName|companyId|companyName|email|profile)|^name$/u,
      `${key} names no one`,
    );
  }
});
