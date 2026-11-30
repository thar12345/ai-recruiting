import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingFitJudgeFailureCodes,
  isAutonomousSourcingFitJudgeUnavailableCode,
} from "@provena/application";
import {
  autonomousSourcingFitJudgeJsonSchema,
  autonomousSourcingFitProfileProjectionVersion,
} from "@provena/contracts";
import {
  autonomousSourcingFitJudgeBeginOutcomes,
  autonomousSourcingFitJudgeCapability,
  autonomousSourcingFitJudgeCloseOutcomes,
  autonomousSourcingFitJudgePinOutcomes,
  autonomousSourcingFitJudgePlanOutcomes,
  autonomousSourcingFitJudgeSettleKinds,
  autonomousSourcingFitJudgeSettleOutcomes,
  autonomousSourcingFitJudgeStageOutcomes,
  autonomousSourcingFitRejectionCodes,
  autonomousSourcingFitRejectionSections,
} from "@provena/domain";

/**
 * PRO-792. The fit judge's vocabulary is written in the domain package and again in the doors of its
 * migration, its output schema in the contracts package and again in the prompt row, and the bound
 * vectors in a JSON file and again in the pgTAP suite. Nothing generates one from the other, so this
 * test reads the migration and the suite and fails when a door's outcomes, a closed list, a literal
 * or an embedded document differs from its value. It also fails when a door loses its job type or
 * mode filter, which is what keeps the batch judge and this one from touching each other's rounds,
 * when the settle door stops adding the judged and queued counters the next-round rules read, and
 * when the replaced spend helper loses a term an earlier ticket gave it.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);
const suiteUrl = new URL(
  "../../supabase/tests/371_autonomous_sourcing_fit_judge.test.sql",
  import.meta.url,
);
const vectorsUrl = new URL(
  "../../packages/domain/src/autonomous-sourcing/fit-verdict.vectors.json",
  import.meta.url,
);

async function newestMigrationContaining(
  ...needles: readonly string[]
): Promise<string> {
  const names = (await readdir(migrationsUrl))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .reverse();
  for (const name of names) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    if (needles.every((needle) => sql.includes(needle))) return sql;
  }
  throw new Error(`No migration contains ${needles.join(" and ")}.`);
}

const migration = () =>
  newestMigrationContaining(
    "create function private.begin_autonomous_sourcing_fit_judgement(",
  );

/** The quoted words between the bracket or parenthesis that follows `anchor` and its closing mate. */
function literalsAfter(sql: string, anchor: string): readonly string[] {
  const start = sql.indexOf(anchor);
  assert.notEqual(start, -1, `${anchor} is present`);
  const open = start + anchor.length - 1;
  const closing = sql[open] === "[" ? "]" : ")";
  const close = sql.indexOf(closing, open);
  return Array.from(
    sql.slice(open, close).matchAll(/'([A-Za-z_]+)'/gu),
    (match) => match[1]!,
  );
}

/** The text of one function: from its create statement to the end of its body. */
function functionBody(sql: string, name: string): string {
  const start = sql.search(
    new RegExp(`create (?:or replace )?function ${name}\\(`, "u"),
  );
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("as $function$", start));
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

/**
 * The outcomes a door answers with: every `return query select '<outcome>'::text` and every
 * `outcome := '<outcome>'`, the form of a door with many output columns.
 */
function returnedOutcomes(body: string): readonly string[] {
  return Array.from(
    new Set([
      ...Array.from(
        body.matchAll(/return query select '([a-z_]+)'::text/gu),
        (match) => match[1]!,
      ),
      ...Array.from(
        body.matchAll(/\boutcome := '([a-z_]+)'/gu),
        (match) => match[1]!,
      ),
    ]),
  );
}

/** The outcomes a door's comment lists after "Outcomes:", without remarks in parentheses. */
function commentedOutcomes(sql: string, signature: string): readonly string[] {
  const start = sql.indexOf(`comment on function ${signature} is`);
  assert.notEqual(start, -1, `${signature} has a comment`);
  const text = sql.slice(start, sql.indexOf("';", start));
  const list = /Outcomes: ([^.]+)\./u.exec(text)?.[1];
  assert.ok(list, `${signature} lists its outcomes`);
  return list
    .replace(/\([^)]*\)/gu, "")
    .split(",")
    .map((word) => word.trim());
}

const sorted = (values: readonly string[]) => [...values].sort();

const doors = {
  begin: {
    domain: autonomousSourcingFitJudgeBeginOutcomes,
    name: "private.begin_autonomous_sourcing_fit_judgement",
    signature:
      "private.begin_autonomous_sourcing_fit_judgement(uuid, uuid, uuid, uuid)",
  },
  close: {
    domain: autonomousSourcingFitJudgeCloseOutcomes,
    name: "private.close_autonomous_sourcing_fit_judge_stage",
    signature: "private.close_autonomous_sourcing_fit_judge_stage(uuid, uuid)",
  },
  pin: {
    domain: autonomousSourcingFitJudgePinOutcomes,
    name: "private.pin_autonomous_sourcing_fit_judge_prompt",
    signature: "private.pin_autonomous_sourcing_fit_judge_prompt(uuid)",
  },
  plan: {
    domain: autonomousSourcingFitJudgePlanOutcomes,
    name: "private.plan_autonomous_sourcing_fit_judgements",
    signature:
      "private.plan_autonomous_sourcing_fit_judgements(uuid, uuid, uuid[])",
  },
  settle: {
    domain: autonomousSourcingFitJudgeSettleOutcomes,
    name: "private.settle_autonomous_sourcing_fit_judgement",
    signature:
      "private.settle_autonomous_sourcing_fit_judgement(uuid, uuid, uuid, text, jsonb, jsonb, text, integer, integer, bigint, text)",
  },
  stage: {
    domain: autonomousSourcingFitJudgeStageOutcomes,
    name: "private.load_autonomous_sourcing_fit_judge_stage",
    signature: "private.load_autonomous_sourcing_fit_judge_stage(uuid, uuid)",
  },
} as const;

test("every door answers exactly the domain's outcomes, in its body and its comment", async () => {
  const sql = await migration();
  for (const door of Object.values(doors)) {
    assert.deepEqual(
      sorted(returnedOutcomes(functionBody(sql, door.name))),
      sorted(door.domain),
      `${door.name} answers the domain's outcomes`,
    );
    assert.deepEqual(
      sorted(commentedOutcomes(sql, door.signature)),
      sorted(door.domain),
      `${door.name} lists the domain's outcomes in its comment`,
    );
  }
});

test("the settle door accepts exactly the domain's call kinds", async () => {
  const sql = await migration();
  const body = functionBody(sql, doors.settle.name);
  assert.deepEqual(literalsAfter(body, "p_kind not in ("), [
    ...autonomousSourcingFitJudgeSettleKinds,
  ]);
});

test("the doors that read the round's job run filter on the persona round's job type and mode, and on no other", async () => {
  const sql = await migration();
  for (const door of [
    doors.pin,
    doors.stage,
    doors.plan,
    doors.begin,
    doors.close,
  ]) {
    const body = functionBody(sql, door.name);
    assert.ok(
      body.includes("'run-autonomous-sourcing-persona-cycle-v1'"),
      `${door.name} filters on the persona round's job type`,
    );
    assert.ok(
      body.includes("persona_mode <> 'role_personas'"),
      `${door.name} filters on the persona mode`,
    );
    assert.ok(
      !body.includes("'run-autonomous-sourcing-cycle-v1'"),
      `${door.name} does not name the per-company job type`,
    );
  }
});

test("the prompt row is inactive, has the domain's capability and carries the contracts' output schema", async () => {
  const sql = await migration();
  assert.ok(
    sql.includes(
      `'ad000000-0000-4000-8000-000000000001'::uuid, '${autonomousSourcingFitJudgeCapability}', 1,`,
    ),
    "the insert names the reviewed id, the domain's capability and version 1",
  );
  assert.ok(sql.includes("'openai', 'gpt-6-sol', new_prompt, new_schema"));
  assert.ok(sql.includes("new_schema_hash, 'high'"));
  assert.ok(
    !/insert into app\.ai_prompt_versions \([^)]*activated_at/u.test(sql),
    "the row is inserted with no activation time",
  );
  assert.ok(
    sql.includes("and prompt_row.activated_at is null"),
    "an existing row must be the inactive seed",
  );
  const block =
    /new_schema constant jsonb := \$schema\$([\s\S]*?)\$schema\$::jsonb;/u.exec(
      sql,
    )?.[1];
  assert.ok(block, "the prompt block carries the schema literal");
  assert.deepEqual(
    JSON.parse(block),
    JSON.parse(JSON.stringify(autonomousSourcingFitJudgeJsonSchema)),
  );
});

test("the SQL projection version is the contracts' constant", async () => {
  const sql = await migration();
  const body = functionBody(
    sql,
    "private.autonomous_sourcing_fit_judge_projection_version",
  );
  assert.match(
    body,
    new RegExp(
      `select ${String(autonomousSourcingFitProfileProjectionVersion)};`,
      "u",
    ),
  );
  assert.ok(
    functionBody(sql, doors.begin.name).includes(
      "private.autonomous_sourcing_fit_judge_projection_version()",
    ),
    "the begin door writes and returns that version",
  );
});

test("the settle door adds the judged and queued counters in the final cycle update, and nothing else touches them", async () => {
  const sql = await migration();
  const body = functionBody(sql, doors.settle.name);
  const update = body.slice(
    body.indexOf("update app.autonomous_sourcing_cycles as cycle_row set"),
  );
  assert.ok(
    update.includes("judged_count = cycle_row.judged_count + n_judged,"),
  );
  assert.ok(
    update.includes("queued_count = cycle_row.queued_count + n_queued,"),
  );
  assert.ok(
    update.includes("cost_micro_usd = cycle_row.cost_micro_usd + charged,"),
    "the cost and the counters move in one update",
  );
  assert.equal(
    body.split("judged_count = cycle_row.judged_count").length,
    2,
    "the counters are written once",
  );
  assert.ok(
    !/autonomous_sourcing_role_personas/u.test(body),
    "no persona row, and so no persona counter, is touched",
  );
  for (const other of [
    doors.pin,
    doors.stage,
    doors.plan,
    doors.begin,
    doors.close,
  ]) {
    assert.ok(
      !/judged_count|queued_count/u.test(functionBody(sql, other.name)),
      `${other.name} writes neither counter`,
    );
  }
});

test("the replaced spend helper keeps every earlier term and adds the fit judge's key", async () => {
  const sql = await migration();
  const body = functionBody(sql, "private.autonomous_sourcing_cycle_spend");
  for (const term of [
    "app.autonomous_sourcing_searches",
    "app.autonomous_sourcing_persona_searches",
    "app.autonomous_sourcing_company_lookups",
    "app.autonomous_sourcing_stage_lookups",
    "app.autonomous_sourcing_cycle_personas",
    "app.autonomous_sourcing_judgement_batches",
    "app.autonomous_sourcing_persona_runs",
    "'autonomous_sourcing_persona'::text as capability",
    "'autonomous_sourcing_judgement'::text",
    "'autonomous_sourcing_role_personas'::text",
    "'autonomous-sourcing-persona:'",
    "'autonomous-sourcing-judgement:'",
    "'autonomous-sourcing-role-personas:'",
  ]) {
    assert.ok(body.includes(term), `the spend helper keeps ${term}`);
  }
  assert.ok(body.includes("'autonomous_sourcing_fit_judge'::text,"));
  assert.ok(
    body.includes("'autonomous-sourcing-fit-judge:' || fit_batch.id::text"),
  );
  const reliance = sql.slice(
    0,
    sql.indexOf("-- 1. The prompt, seeded inactive"),
  );
  for (const term of [
    "autonomous_sourcing_stage_lookups",
    "autonomous_sourcing_persona_runs",
    "autonomous_sourcing_persona_searches",
  ]) {
    assert.ok(
      reliance.includes(`'${term}'`),
      `the reliance check pins ${term} in the live helper`,
    );
  }
  // The call number the begin door writes is the one the spend helper looks up.
  assert.ok(
    functionBody(sql, doors.begin.name).includes(
      "'autonomous-sourcing-fit-judge:' || batch_record.id::text || ':' || call_number::text",
    ),
  );
});

test("the pgTAP suite carries the shared bound vectors as a literal", async () => {
  const [suite, vectors] = await Promise.all([
    readFile(suiteUrl, "utf8"),
    readFile(vectorsUrl, "utf8"),
  ]);
  const block = /\$fit_bounds\$\n([\s\S]*?)\n\$fit_bounds\$/u.exec(suite)?.[1];
  assert.ok(block, "the suite carries the fit_bounds literal");
  const expected = (JSON.parse(vectors) as { bounds: readonly unknown[] })
    .bounds;
  assert.deepEqual(JSON.parse(block), expected);
});

test("the fit repair check lists the domain's rejection codes and sections", async () => {
  const sql = await migration();
  const body = functionBody(
    sql,
    "private.autonomous_sourcing_fit_repair_json_is_valid",
  );
  assert.deepEqual(literalsAfter(body, "(rejection.entry ->> 'code') in ("), [
    ...autonomousSourcingFitRejectionCodes,
  ]);
  assert.deepEqual(
    literalsAfter(body, "(rejection.entry ->> 'section') in ("),
    [...autonomousSourcingFitRejectionSections],
  );
});

test("the settle door's failure codes are the application's, less the one the step reports as an invalid row", async () => {
  const sql = await migration();
  const body = functionBody(sql, doors.settle.name);
  const failures = autonomousSourcingFitJudgeFailureCodes.filter(
    (code) => code !== "autonomous_sourcing_fit_judge_output_invalid",
  );
  assert.deepEqual(
    literalsAfter(
      body,
      "(p_kind = 'provider_failed' and (p_error_code is null or p_error_code not in (",
    ),
    failures,
  );
  assert.deepEqual(
    literalsAfter(
      body,
      "(p_kind = 'judge_unavailable' and (p_error_code is null or p_error_code not in (",
    ),
    failures.filter((code) =>
      isAutonomousSourcingFitJudgeUnavailableCode(code),
    ),
  );
});
