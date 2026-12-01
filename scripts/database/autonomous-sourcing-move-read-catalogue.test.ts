import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { autonomousSourcingMoveReadJsonSchema } from "@provena/contracts";
import {
  autonomousSourcingMoveBands,
  autonomousSourcingMoveDirections,
  autonomousSourcingMoveFactKinds,
  autonomousSourcingMoveFactsMaximum,
  autonomousSourcingMoveReadBeginOutcomes,
  autonomousSourcingMoveReadCapability,
  autonomousSourcingMoveReadCloseOutcomes,
  autonomousSourcingMoveReadInvalidReasons,
  autonomousSourcingMoveReadMaximumAttempts,
  autonomousSourcingMoveReadSettleKinds,
  autonomousSourcingMoveReadSettleOutcomes,
  autonomousSourcingMoveReadSignalOutcomes,
  autonomousSourcingMoveReadSkipReasons,
  autonomousSourcingMoveReadStageOutcomes,
  autonomousSourcingMoveReadStatuses,
  autonomousSourcingMoveReadWebOutcomes,
  autonomousSourcingMoveSignalKinds,
  autonomousSourcingMoveStrengths,
  autonomousSourcingMoveTenureFactKinds,
  autonomousSourcingVestingStages,
} from "@provena/domain";

import { reviewedLocalPrompts } from "../local/ai-prompts.ts";

/**
 * PRO-793. The willingness read's vocabulary is written in the domain package and again in the doors
 * and checks of its migration, its output schema in the contracts package and again in the prompt
 * row, and its vectors in a JSON file and again in the pgTAP suite. Nothing generates one from the
 * other, so this test reads the migration and the suite and fails when a door's outcomes, a closed
 * list, a literal or an embedded document differs from its value. It also fails when a door loses its
 * job type or mode filter, when the preview of the reject sample drifts from the draw, when a replaced
 * spend helper loses a term an earlier ticket gave it, and when a column is added to the judgements
 * without deciding whether a read freezes it.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);
const suiteUrl = new URL(
  "../../supabase/tests/373_autonomous_sourcing_move_read.test.sql",
  import.meta.url,
);
const vectorsUrl = new URL(
  "../../packages/domain/src/autonomous-sourcing/move-read.vectors.json",
  import.meta.url,
);
const prismaUrl = new URL(
  "../../packages/database/prisma/schema.prisma",
  import.meta.url,
);

async function migrationFiles(): Promise<readonly string[]> {
  return (await readdir(migrationsUrl))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .reverse();
}

/** The newest migration containing every needle, optionally leaving this change's own out. */
async function newestMigrationContaining(
  needles: readonly string[],
  excludeThis = false,
): Promise<string> {
  for (const name of await migrationFiles()) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    if (excludeThis && sql.includes("autonomous_sourcing_move_reads")) continue;
    if (needles.every((needle) => sql.includes(needle))) return sql;
  }
  throw new Error(`No migration contains ${needles.join(" and ")}.`);
}

const migration = () =>
  newestMigrationContaining([
    "create function private.begin_autonomous_sourcing_move_read(",
  ]);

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
const squash = (text: string) => text.replace(/\s+/gu, " ").trim();

const doors = {
  begin: {
    domain: autonomousSourcingMoveReadBeginOutcomes,
    name: "private.begin_autonomous_sourcing_move_read",
    signature:
      "private.begin_autonomous_sourcing_move_read(uuid, uuid, uuid, jsonb, date)",
  },
  close: {
    domain: autonomousSourcingMoveReadCloseOutcomes,
    name: "private.close_autonomous_sourcing_move_read_stage",
    signature:
      "private.close_autonomous_sourcing_move_read_stage(uuid, uuid, text)",
  },
  settle: {
    domain: autonomousSourcingMoveReadSettleOutcomes,
    name: "private.settle_autonomous_sourcing_move_read",
    signature:
      "private.settle_autonomous_sourcing_move_read(uuid, uuid, uuid, text, jsonb, text, integer, integer, bigint, text)",
  },
  signals: {
    domain: autonomousSourcingMoveReadSignalOutcomes,
    name: "private.read_autonomous_sourcing_move_signals",
    signature:
      "private.read_autonomous_sourcing_move_signals(uuid, uuid, text)",
  },
  stage: {
    domain: autonomousSourcingMoveReadStageOutcomes,
    name: "private.load_autonomous_sourcing_move_read_stage",
    signature:
      "private.load_autonomous_sourcing_move_read_stage(uuid, uuid, integer)",
  },
  web: {
    domain: autonomousSourcingMoveReadWebOutcomes,
    name: "private.load_autonomous_sourcing_move_reads",
    signature:
      "private.load_autonomous_sourcing_move_reads(uuid, uuid, uuid, uuid[])",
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

test("the closed lists of the table, the doors and the helpers are the domain's", async () => {
  const sql = await migration();
  const table = sql.slice(
    sql.indexOf("create table app.autonomous_sourcing_move_reads"),
    sql.indexOf("comment on table app.autonomous_sourcing_move_reads"),
  );
  assert.deepEqual(literalsAfter(table, "status in ("), [
    ...autonomousSourcingMoveReadStatuses,
  ]);
  assert.deepEqual(literalsAfter(table, "invalid_reason in ("), [
    ...autonomousSourcingMoveReadInvalidReasons,
  ]);
  assert.deepEqual(literalsAfter(table, "skip_reason in ("), [
    ...autonomousSourcingMoveReadSkipReasons,
  ]);
  assert.ok(
    table.includes(
      `attempt_count between 0 and ${String(autonomousSourcingMoveReadMaximumAttempts)}`,
    ),
  );
  assert.deepEqual(
    literalsAfter(
      functionBody(sql, doors.close.name),
      "p_skip_reason not in (",
    ),
    [...autonomousSourcingMoveReadSkipReasons],
  );
  const settle = functionBody(sql, doors.settle.name);
  assert.deepEqual(literalsAfter(settle, "p_kind not in ("), [
    ...autonomousSourcingMoveReadSettleKinds,
  ]);
  assert.deepEqual(
    literalsAfter(settle, "(p_answer ->> 'invalidReason') not in ("),
    [...autonomousSourcingMoveReadInvalidReasons],
  );
  assert.ok(
    functionBody(sql, doors.begin.name).includes(
      `attempt_count >= ${String(autonomousSourcingMoveReadMaximumAttempts)}`,
    ),
  );
  assert.ok(
    settle.includes(
      `attempt_count >= ${String(autonomousSourcingMoveReadMaximumAttempts)}`,
    ),
  );

  const facts = functionBody(
    sql,
    "private.autonomous_sourcing_move_facts_are_valid",
  );
  assert.deepEqual(
    sorted(
      Array.from(
        facts.matchAll(/fact_kind = '([a-z_]+)'/gu),
        (match) => match[1]!,
      ),
    ),
    sorted(autonomousSourcingMoveFactKinds),
  );
  assert.ok(
    facts.includes(
      `pg_catalog.jsonb_array_length(p_facts) > ${String(autonomousSourcingMoveFactsMaximum)}`,
    ),
  );
  assert.deepEqual(literalsAfter(facts, "(fact ->> 'stage') not in ("), [
    ...autonomousSourcingVestingStages,
  ]);
  assert.deepEqual(literalsAfter(facts, "(fact ->> 'event') not in ("), [
    ...autonomousSourcingMoveSignalKinds,
  ]);
  assert.deepEqual(literalsAfter(facts, "(fact ->> 'strength') not in ("), [
    ...autonomousSourcingMoveStrengths,
  ]);
  assert.deepEqual(
    literalsAfter(
      functionBody(sql, "private.autonomous_sourcing_move_facts_have_signal"),
      "(element.value ->> 'kind') not in (",
    ),
    [...autonomousSourcingMoveTenureFactKinds],
  );
  assert.deepEqual(
    literalsAfter(
      functionBody(sql, "private.autonomous_sourcing_move_factors_are_valid"),
      "(factor ->> 'direction') not in (",
    ),
    [...autonomousSourcingMoveDirections],
  );
  const band = functionBody(sql, "private.autonomous_sourcing_move_band");
  assert.ok(band.includes("p_score <= 33 then 'low'"));
  assert.ok(band.includes("p_score <= 66 then 'medium'"));
  assert.ok(band.includes("else 'high'"));
  assert.deepEqual([...autonomousSourcingMoveBands], ["low", "medium", "high"]);
});

test("the doors that read the round's job run filter on the persona round's job type and mode, and on no other", async () => {
  const sql = await migration();
  for (const door of [doors.stage, doors.signals, doors.begin, doors.close]) {
    const body = functionBody(sql, door.name);
    assert.ok(
      body.includes("'run-autonomous-sourcing-persona-cycle-v1'"),
      `${door.name} filters on the persona round's job type`,
    );
    assert.ok(
      body.includes("persona_mode"),
      `${door.name} filters on the persona mode`,
    );
    assert.ok(
      !body.includes("'run-autonomous-sourcing-cycle-v1'"),
      `${door.name} does not name the per-company job type`,
    );
  }
});

test("the prompt row is inactive, has the domain's capability, the pinned model and effort and the contracts' schema", async () => {
  const sql = await migration();
  const pin = reviewedLocalPrompts.find(
    (item) => item.capability === autonomousSourcingMoveReadCapability,
  );
  assert.ok(pin, "the capability has a local pin");
  assert.ok(
    sql.includes(
      `'${pin.id}'::uuid, '${autonomousSourcingMoveReadCapability}', ${String(pin.version)},`,
    ),
    "the insert names the pinned id, the domain's capability and its version",
  );
  assert.ok(
    sql.includes(
      `'${pin.provider}', '${pin.model}', new_prompt, new_schema, new_schema_hash, 'medium'`,
    ),
  );
  assert.ok(
    !/insert into app\.ai_prompt_versions \([^)]*activated_at/u.test(sql),
    "the row is inserted with no activation time",
  );
  const block =
    /new_schema constant jsonb := \$schema\$([\s\S]*?)\$schema\$::jsonb;/u.exec(
      sql,
    )?.[1];
  assert.ok(block, "the prompt block carries the schema literal");
  assert.deepEqual(
    JSON.parse(block),
    JSON.parse(JSON.stringify(autonomousSourcingMoveReadJsonSchema)),
  );
});

test("the pgTAP suite carries the shared vectors as a literal and announces their counts", async () => {
  const [suite, vectors] = await Promise.all([
    readFile(suiteUrl, "utf8"),
    readFile(vectorsUrl, "utf8"),
  ]);
  const block = /\$move_vectors\$\n([\s\S]*?)\n\$move_vectors\$/u.exec(
    suite,
  )?.[1];
  assert.ok(block, "the suite carries the move_vectors literal");
  const expected = JSON.parse(vectors) as Record<string, readonly unknown[]>;
  assert.deepEqual(JSON.parse(block), expected);
  for (const [key, label] of [
    ["band", "band"],
    ["facts", "fact list"],
    ["invalidFacts", "invalid list"],
    ["factorLists", "stored-factor"],
  ] as const) {
    assert.ok(
      suite.includes(
        `'there are ${String(expected[key]!.length)} shared ${label} vectors'`,
      ),
      `the suite announces the ${label} vector count`,
    );
  }
});

test("the reject sample preview copies the draw's pool, size and order", async () => {
  const sql = await migration();
  const draw = squash(
    await readFile(
      new URL(
        "20261121174920_autonomous_sourcing_reject_sample.sql",
        migrationsUrl,
      ),
      "utf8",
    ),
  );
  const preview = squash(
    functionBody(sql, "private.autonomous_sourcing_reject_sample_preview"),
  );
  for (const expression of [
    "pg_catalog.md5(p_cycle_id::text || ':' || pooled.id::text) as draw_key",
    "pooled.status = 'hidden' and not pooled.reject_sample and exists ( select 1 from app.autonomous_sourcing_judgements as judgement_row where judgement_row.result_id = pooled.id and judgement_row.cycle_id = p_cycle_id and judgement_row.status = 'judged' and judgement_row.verdict = 'no')",
    "+ 99) / 100)::integer",
    "order by picked.draw_key, picked.id",
    "policy_row.reject_sample_percent",
    "policy_row.reject_sample_max",
  ]) {
    assert.ok(draw.includes(expression), `the draw holds: ${expression}`);
    assert.ok(preview.includes(expression), `the preview holds: ${expression}`);
  }
  assert.ok(
    !preview.includes("reject_sample_drawn_at") &&
      !preview.includes("'completed'"),
    "the preview ignores the draw's guards on the cycle's status and its once-only marker",
  );
});

test("the replaced spend helpers are the live bodies with only the willingness terms added", async () => {
  const sql = await migration();
  const withoutMove = (body: string, snippets: readonly string[]) =>
    snippets.reduce((text, snippet) => {
      assert.ok(text.includes(snippet), `the helper holds ${snippet}`);
      return text.replace(snippet, "");
    }, body);

  const spendBefore = functionBody(
    await newestMigrationContaining(
      ["create or replace function private.autonomous_sourcing_cycle_spend("],
      true,
    ),
    "private.autonomous_sourcing_cycle_spend",
  );
  const spend = functionBody(sql, "private.autonomous_sourcing_cycle_spend");
  assert.equal(
    squash(
      withoutMove(spend, [
        `
      + coalesce((
        select pg_catalog.sum(move_row.cost_micro_usd)
        from app.autonomous_sourcing_move_reads as move_row
        where move_row.cycle_id = p_cycle_id), 0)`,
        `
      union all
      select 'autonomous_sourcing_move_read'::text,
        'autonomous-sourcing-move-read:' || move_row.id::text || ':',
        move_row.attempt_count::integer
      from app.autonomous_sourcing_move_reads as move_row
      where move_row.cycle_id = p_cycle_id`,
        `
      + (select pg_catalog.count(*)
        from app.autonomous_sourcing_move_reads as move_row
        where move_row.cycle_id = p_cycle_id
          and move_row.status = 'reading'
          and private.ai_run_is_open(move_row.ai_run_id))`,
      ]),
    ),
    squash(spendBefore),
    "the spend helper is the fit judge's body plus the willingness terms",
  );

  const inflightBefore = functionBody(
    await newestMigrationContaining(
      [
        "create or replace function private.autonomous_sourcing_role_inflight_micro_usd(",
      ],
      true,
    ),
    "private.autonomous_sourcing_role_inflight_micro_usd",
  );
  const inflight = functionBody(
    sql,
    "private.autonomous_sourcing_role_inflight_micro_usd",
  );
  assert.equal(
    squash(
      withoutMove(inflight, [
        `
    + (select pg_catalog.count(*)
      from app.autonomous_sourcing_move_reads as move_row
      join app.autonomous_sourcing_cycles as move_cycle on move_cycle.id = move_row.cycle_id
      where move_row.role_id = p_role_id
        and move_row.status = 'reading'
        and move_cycle.status not in ('completed', 'failed')
        and private.ai_run_is_open(move_row.ai_run_id))
      * private.autonomous_sourcing_move_read_reserve_micro_usd()`,
      ]),
    ),
    squash(inflightBefore),
    "the in-flight helper is the live body plus the willingness term",
  );

  // The earlier terms the two replaced bodies carry are the ones the reliance check pins.
  const reliance = sql.slice(
    0,
    sql.indexOf("-- 1. The prompt, seeded inactive"),
  );
  for (const term of [
    "autonomous_sourcing_stage_lookups",
    "autonomous_sourcing_persona_runs",
    "autonomous_sourcing_persona_searches",
    "autonomous_sourcing_judgement_batches",
    "autonomous-sourcing-fit-judge",
  ]) {
    assert.ok(reliance.includes(term), `the reliance check pins ${term}`);
  }
  // The key the begin door writes is the one the spend helper looks up.
  assert.ok(
    functionBody(sql, doors.begin.name).includes(
      "'autonomous-sourcing-move-read:' || row_id::text || ':' || next_attempt::text",
    ),
  );
});

test("every column of the judgements is either frozen once a read follows it or text the redaction blanks", async () => {
  const [sql, prisma] = await Promise.all([
    migration(),
    readFile(prismaUrl, "utf8"),
  ]);
  const model = /model autonomous_sourcing_judgements \{([\s\S]*?)\n\}/u.exec(
    prisma,
  )?.[1];
  assert.ok(model, "the projection holds the judgements");
  const columns = Array.from(
    model.matchAll(
      /^ {2}([a-z_]+)\s+(?:String|Int|Json|DateTime|BigInt|Boolean)\??\b/gmu,
    ),
    (match) => match[1]!,
  );
  assert.ok(columns.includes("fit_rank") && columns.includes("verdict"));
  const redactable = [
    "must_have_readings_json",
    "anti_patterns_json",
    "reason",
    "fit_must_haves_json",
    "fit_nice_to_haves_json",
    "fit_anti_patterns_json",
    "still_to_check",
  ];
  const body = functionBody(
    sql,
    "private.guard_autonomous_sourcing_judgement_after_move_read",
  );
  for (const column of columns) {
    assert.equal(
      body.includes(`old.${column}`),
      !redactable.includes(column),
      `${column} is ${redactable.includes(column) ? "redactable text" : "frozen"}`,
    );
  }
});
