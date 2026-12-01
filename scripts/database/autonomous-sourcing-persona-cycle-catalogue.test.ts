import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { autonomousSourcingPersonaCycleRequestedEventName } from "@provena/contracts";
import {
  autonomousSourcingCyclePanelOutcomes,
  autonomousSourcingCycleTriggers,
  autonomousSourcingPersonaCycleClaimOutcomes,
  autonomousSourcingPersonaCycleCountKeys,
  autonomousSourcingPersonaCycleDeadLetterOutcomes,
  autonomousSourcingPersonaCycleFinalizeOutcomes,
  autonomousSourcingPersonaCycleJobType,
  autonomousSourcingPersonaCycleMoveOutcomes,
  autonomousSourcingPersonaCycleOpenOutcomes,
  autonomousSourcingPersonaCycleStages,
  autonomousSourcingPersonaCycleWriterOutcomes,
  autonomousSourcingPersonaCycleWriterStates,
  autonomousSourcingPersonaSearchDropCountKeys,
} from "@provena/domain";

/**
 * PRO-789. The persona round's vocabulary is written in the domain package and again in the doors of
 * its migration. Nothing generates one from the other, so this test reads the migration and fails when
 * a door's outcomes, a closed list or a literal differs from the domain value. It also fails when a
 * claim door loses its job type or mode filter, which is the only thing that keeps the two round
 * functions from claiming one cycle, when the first claim stops refreshing the target list the way the
 * per-company claim does, and when the stop reasons a round may close with differ from the cycles'
 * check or from the application's type.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);
const applicationCycleUrl = new URL(
  "../../packages/application/src/autonomous-sourcing-cycle.ts",
  import.meta.url,
);

async function migrationsContaining(
  ...needles: readonly string[]
): Promise<readonly string[]> {
  const names = (await readdir(migrationsUrl))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .reverse();
  const found: string[] = [];
  for (const name of names) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    if (needles.every((needle) => sql.includes(needle))) found.push(sql);
  }
  return found;
}

async function newestMigrationContaining(
  ...needles: readonly string[]
): Promise<string> {
  const [newest] = await migrationsContaining(...needles);
  if (newest === undefined) {
    throw new Error(`No migration contains ${needles.join(" and ")}.`);
  }
  return newest;
}

const migration = () =>
  newestMigrationContaining(
    "create function private.open_autonomous_sourcing_persona_cycle(",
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

/** The outcomes a door answers with: every `return query select '<outcome>'::text`. */
function returnedOutcomes(body: string): readonly string[] {
  return Array.from(
    new Set(
      Array.from(
        body.matchAll(/return query select '([a-z_]+)'::text/gu),
        (match) => match[1]!,
      ),
    ),
  );
}

/** The outcomes a door's comment lists after "outcomes:", without remarks in parentheses. */
function commentedOutcomes(sql: string, signature: string): readonly string[] {
  const start = sql.indexOf(`comment on function ${signature} is`);
  assert.notEqual(start, -1, `${signature} has a comment`);
  const text = sql.slice(start, sql.indexOf("';", start));
  const list = /outcomes: ([^.]+)\./u.exec(text)?.[1];
  assert.ok(list, `${signature} lists its outcomes`);
  return list
    .replace(/\([^)]*\)/gu, "")
    .split(",")
    .map((word) => word.trim());
}

const sorted = (values: readonly string[]) => [...values].sort();

const doors = {
  claim: {
    domain: autonomousSourcingPersonaCycleClaimOutcomes,
    name: "private.claim_autonomous_sourcing_persona_cycle",
    signature: "private.claim_autonomous_sourcing_persona_cycle(uuid, boolean)",
  },
  dead: {
    domain: autonomousSourcingPersonaCycleDeadLetterOutcomes,
    name: "private.dead_letter_autonomous_sourcing_persona_cycle",
    signature: "private.dead_letter_autonomous_sourcing_persona_cycle(uuid)",
  },
  finalize: {
    domain: autonomousSourcingPersonaCycleFinalizeOutcomes,
    name: "private.finalize_autonomous_sourcing_persona_cycle",
    signature:
      "private.finalize_autonomous_sourcing_persona_cycle(uuid, uuid, text)",
  },
  move: {
    domain: autonomousSourcingPersonaCycleMoveOutcomes,
    name: "private.move_autonomous_sourcing_persona_cycle_stage",
    signature:
      "private.move_autonomous_sourcing_persona_cycle_stage(uuid, uuid, text)",
  },
  panel: {
    domain: autonomousSourcingCyclePanelOutcomes,
    name: "private.load_autonomous_sourcing_cycle_panel",
    signature: "private.load_autonomous_sourcing_cycle_panel(uuid, uuid, uuid)",
  },
  stage: {
    domain: autonomousSourcingPersonaCycleClaimOutcomes,
    name: "private.claim_autonomous_sourcing_persona_cycle_stage_lookups",
    signature:
      "private.claim_autonomous_sourcing_persona_cycle_stage_lookups(uuid, text)",
  },
  writer: {
    domain: autonomousSourcingPersonaCycleWriterOutcomes,
    name: "private.load_autonomous_sourcing_persona_cycle_writer",
    signature: "private.load_autonomous_sourcing_persona_cycle_writer(uuid)",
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

test("the open door answers the domain's outcomes: its own and the blockers of the per-company start", async () => {
  const sql = await migration();
  const body = functionBody(
    sql,
    "private.open_autonomous_sourcing_persona_cycle",
  );
  // The blocker is patched in place by later migrations, so its codes are read from the application's
  // type of the per-company start, which the activity catalogue holds to the same list.
  const application = await readFile(applicationCycleUrl, "utf8");
  const blockerType = application.slice(
    application.indexOf("export type AutonomousSourcingStartBlocker ="),
    application.indexOf(
      ";",
      application.indexOf("AutonomousSourcingStartBlocker ="),
    ),
  );
  const blockerCodes = Array.from(
    blockerType.matchAll(/"([a-z_]+)"/gu),
    (match) => match[1]!,
  );
  assert.equal(blockerCodes.length, 11);
  const own = returnedOutcomes(body).filter((outcome) => outcome !== "refusal");
  assert.deepEqual(
    sorted([...new Set([...own, ...blockerCodes])]),
    sorted(autonomousSourcingPersonaCycleOpenOutcomes),
    "the door's own outcomes and the blocker's codes are the domain's list",
  );
  assert.ok(
    body.includes("return query select refusal, null::uuid"),
    "a blocker's code is answered as it is",
  );
  assert.deepEqual(
    sorted(
      commentedOutcomes(
        sql,
        "private.open_autonomous_sourcing_persona_cycle(uuid, uuid, text, uuid, uuid, uuid)",
      ),
    ),
    sorted(autonomousSourcingPersonaCycleOpenOutcomes),
  );
});

test("the open door writes the function's job type, the event's name and the domain's triggers", async () => {
  const sql = await migration();
  const body = functionBody(
    sql,
    "private.open_autonomous_sourcing_persona_cycle",
  );
  assert.ok(
    body.includes(`'${autonomousSourcingPersonaCycleJobType}'`),
    "the job run's type is the domain's job type",
  );
  assert.ok(
    body.includes(`'${autonomousSourcingPersonaCycleRequestedEventName}'`),
    "the outbox event's type is the contract's name",
  );
  assert.deepEqual(literalsAfter(body, "p_trigger not in ("), [
    ...autonomousSourcingCycleTriggers,
  ]);
  assert.ok(
    body.includes("'role_personas', p_brief_id"),
    "the cycle opens in the role_personas mode with its brief",
  );
  const check = sql.slice(
    sql.indexOf("job_runs_autonomous_sourcing_persona_cycle_shape_check\n"),
  );
  assert.ok(
    check.includes(`job_type <> '${autonomousSourcingPersonaCycleJobType}'`),
    "the job run check names the same job type",
  );
});

test("the payload of the outbox event has the keys of the envelope and nothing else", async () => {
  const sql = await migration();
  const body = functionBody(
    sql,
    "private.open_autonomous_sourcing_persona_cycle",
  );
  const payload = body.slice(
    body.indexOf("'provena/autonomous-sourcing-persona-cycle.requested.v1',"),
    body.indexOf("'autonomous-sourcing-persona-cycle.requested.v1:'"),
  );
  assert.deepEqual(
    Array.from(payload.matchAll(/^\s+'([A-Za-z]+)', /gmu), (m) => m[1]!),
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
  );
});

test("both claim doors filter on the persona round's job type and mode, and on no other job type", async () => {
  const sql = await migration();
  for (const door of [doors.claim, doors.stage, doors.move, doors.finalize]) {
    const body = functionBody(sql, door.name);
    assert.ok(
      body.includes(`job_type = '${autonomousSourcingPersonaCycleJobType}'`),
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
  assert.ok(
    functionBody(sql, doors.dead.name).includes(
      `job_type = '${autonomousSourcingPersonaCycleJobType}'`,
    ),
  );
});

test("the claims interrupt what a dead holder left and the first claim refreshes the target list", async () => {
  const sql = await migration();
  const claim = functionBody(sql, doors.claim.name);
  const stage = functionBody(sql, doors.stage.name);
  for (const body of [claim, stage]) {
    for (const interrupt of [
      "private.interrupt_autonomous_sourcing_lookups(cycle_record.id)",
      "private.interrupt_autonomous_sourcing_persona_searches(cycle_record.id, false)",
      "private.interrupt_autonomous_sourcing_judgement_batches(cycle_record.id)",
    ]) {
      assert.ok(body.includes(interrupt), `a claim calls ${interrupt}`);
    }
  }
  for (const copied of [
    "private.autonomous_sourcing_company_text(",
    "on conflict (role_id, source_key) where source_group = 'mentioned' do update set",
    "private.record_autonomous_sourcing_mentioned_sources(",
    "private.autonomous_sourcing_target_list_build_inputs_stale(",
    "private.queue_autonomous_sourcing_target_list_build(",
    "private.select_market_target_companies(cycle_record.id)",
  ]) {
    assert.ok(claim.includes(copied), `the first claim contains ${copied}`);
  }
  assert.ok(
    claim.includes("cycle_record.status = 'queued' and p_refresh_targets"),
    "the refresh is the claim of a queued round that asks for it",
  );
  const reliance = sql.slice(0, sql.indexOf("-- 1. The job run of a persona"));
  for (const copied of [
    "private.record_autonomous_sourcing_mentioned_sources(",
    "private.autonomous_sourcing_target_list_build_inputs_stale(",
    "private.queue_autonomous_sourcing_target_list_build(",
    "private.select_market_target_companies(",
  ]) {
    assert.ok(
      reliance.includes(copied),
      `the reliance check pins ${copied} in the live per-company claim`,
    );
  }
});

test("a round moves only to the domain's stages, and judging settles the planned searches", async () => {
  const sql = await migration();
  const body = functionBody(sql, doors.move.name);
  assert.deepEqual(literalsAfter(body, "p_to_status not in ("), [
    ...autonomousSourcingPersonaCycleStages,
  ]);
  assert.ok(
    body.includes(
      "private.not_reach_autonomous_sourcing_persona_searches(cycle_record.id)",
    ),
  );
  const helper = functionBody(
    sql,
    "private.not_reach_autonomous_sourcing_persona_searches",
  );
  assert.ok(
    helper.includes(
      "private.not_send_autonomous_sourcing_persona_search(planned.id, 'not_reached')",
    ),
  );
  for (const door of [doors.finalize, doors.dead]) {
    assert.ok(
      functionBody(sql, door.name).includes(
        "private.not_reach_autonomous_sourcing_persona_searches(cycle_record.id)",
      ),
      `${door.name} settles what the round never sent`,
    );
  }
  assert.ok(
    functionBody(sql, doors.dead.name).includes(
      "private.interrupt_autonomous_sourcing_persona_searches(cycle_record.id, false)",
    ),
  );
});

test("the finalize door accepts exactly the stop reasons of the cycles' check and the application", async () => {
  const sql = await migration();
  const body = functionBody(sql, doors.finalize.name);
  const accepted = literalsAfter(body, "p_stop_reason not in (");
  const check = await newestMigrationContaining(
    "autonomous_sourcing_cycles_stop_reason_check",
    "stop_reason in (",
  );
  const checked = literalsAfter(
    check.slice(check.indexOf("autonomous_sourcing_cycles_stop_reason_check")),
    "stop_reason in (",
  );
  assert.deepEqual(sorted(accepted), sorted(checked));
  const application = await readFile(applicationCycleUrl, "utf8");
  const typeText = application.slice(
    application.indexOf("export type AutonomousSourcingStopReason ="),
    application.indexOf(
      ";",
      application.indexOf("AutonomousSourcingStopReason ="),
    ),
  );
  const members = Array.from(
    typeText.matchAll(/"([a-z_]+)"/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(sorted(accepted), sorted(members));
});

test("the counts helper has the domain's keys in order and one count for each drop key", async () => {
  const sql = await migration();
  const body = functionBody(
    sql,
    "private.autonomous_sourcing_persona_cycle_counts",
  );
  const keys = Array.from(
    body.matchAll(/^ {4}'([A-Za-z]+)', /gmu),
    (match) => match[1]!,
  );
  assert.deepEqual(keys, [...autonomousSourcingPersonaCycleCountKeys]);
  const dropped = body.slice(
    body.indexOf("'dropped'"),
    body.indexOf("'stored'"),
  );
  assert.deepEqual(
    Array.from(dropped.matchAll(/^ {8}'([A-Za-z]+)', /gmu), (m) => m[1]!),
    [...autonomousSourcingPersonaSearchDropCountKeys],
  );
});

test("the writer door reports the states of the domain from the persona runs' own statuses", async () => {
  const sql = await migration();
  const body = functionBody(sql, doors.writer.name);
  assert.ok(body.includes("'writing'::text") && body.includes("'none'::text"));
  assert.deepEqual(
    sorted(
      [...autonomousSourcingPersonaCycleWriterStates].filter(
        (state) => state !== "none",
      ),
    ),
    sorted(["writing", "completed", "failed"]),
  );
  const writer = await newestMigrationContaining(
    "create table app.autonomous_sourcing_persona_runs",
  );
  assert.deepEqual(
    sorted(literalsAfter(writer, "status in (")),
    sorted(
      [...autonomousSourcingPersonaCycleWriterStates].filter(
        (state) => state !== "none",
      ),
    ),
  );
});

test("every door and helper of the round names this change in its comment", async () => {
  const sql = await migration();
  for (const door of Object.values(doors)) {
    const start = sql.indexOf(`comment on function ${door.signature} is`);
    assert.notEqual(start, -1, `${door.signature} has a comment`);
    assert.ok(sql.slice(start, sql.indexOf("';", start)).includes("PRO-789"));
  }
});
