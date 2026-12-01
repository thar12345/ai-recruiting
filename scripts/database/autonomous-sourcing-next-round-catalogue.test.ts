import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingNextPersonaCycleExtraOutcomes,
  autonomousSourcingExtraRoundOutcomes,
  autonomousSourcingMemberPauseOutcomes,
  autonomousSourcingNextRoundHolds,
  autonomousSourcingNextRoundKinds,
  autonomousSourcingPauseReasons,
  autonomousSourcingPersonaCycleOpenOutcomes,
  autonomousSourcingPersonaVisitOutcomes,
  autonomousSourcingResumeLifted,
  autonomousSourcingResumeV2Outcomes,
  autonomousSourcingRoleSummaryOutcomes,
  autonomousSourcingWeekRuleOutcomes,
  autonomousSourcingWeeklyTargetOutcomes,
  autonomousSourcingWeeklyTargetRange,
} from "@provena/domain";
import { autonomousSourcingPersonaAdvanceRequestedEventName } from "@provena/contracts";

/**
 * PRO-800. The next round rules are written in the domain package and again in the helpers and doors
 * of their migration. Nothing generates one from the other, so this test reads the migration and
 * fails when a door's outcomes, a list or a range differs from the domain value. It also fails when
 * a hold is stored as the pause reason, when the cycle gate stops keeping an earlier term, when the
 * guard reads more than the Member's pause, and when the event the helper writes differs from the
 * contract.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function nextRoundMigration(): Promise<string> {
  const names = (await readdir(migrationsUrl)).filter((name) =>
    name.endsWith("_autonomous_sourcing_next_round.sql"),
  );
  assert.equal(names.length, 1, "exactly one next round migration");
  return readFile(new URL(names[0]!, migrationsUrl), "utf8");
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
const uniqueSorted = (values: readonly string[]) =>
  sorted([...new Set(values)]);

// What a door passes through from the door it calls.
const delegatedResume = ["not_paused", "not_overridable"] as const;

const doors = [
  {
    domain: autonomousSourcingMemberPauseOutcomes,
    name: "private.pause_autonomous_sourcing_by_member",
    passedThrough: [],
    signature:
      "private.pause_autonomous_sourcing_by_member(uuid, uuid, uuid, bigint, uuid, uuid)",
  },
  {
    domain: autonomousSourcingResumeV2Outcomes,
    name: "private.resume_autonomous_sourcing_v2",
    passedThrough: delegatedResume,
    signature:
      "private.resume_autonomous_sourcing_v2(uuid, uuid, uuid, bigint, uuid, uuid)",
  },
  {
    domain: autonomousSourcingExtraRoundOutcomes,
    name: "private.request_autonomous_sourcing_extra_round",
    passedThrough: [],
    signature:
      "private.request_autonomous_sourcing_extra_round(uuid, uuid, uuid, bigint, uuid, uuid)",
  },
  {
    domain: autonomousSourcingWeeklyTargetOutcomes,
    name: "private.update_role_weekly_approval_target",
    passedThrough: [],
    signature:
      "private.update_role_weekly_approval_target(uuid, uuid, uuid, smallint, smallint, uuid)",
  },
  {
    domain: autonomousSourcingRoleSummaryOutcomes,
    name: "private.load_autonomous_sourcing_role_summary",
    passedThrough: [],
    signature:
      "private.load_autonomous_sourcing_role_summary(uuid, uuid, uuid)",
  },
  {
    domain: autonomousSourcingWeekRuleOutcomes,
    name: "private.load_autonomous_sourcing_week_rule",
    passedThrough: [],
    signature: "private.load_autonomous_sourcing_week_rule(uuid, uuid)",
  },
  {
    domain: autonomousSourcingPersonaVisitOutcomes,
    name: "private.advance_autonomous_sourcing_persona_role",
    passedThrough: [],
    signature: "private.advance_autonomous_sourcing_persona_role(uuid, uuid)",
  },
] as const;

test("every door answers exactly the domain's outcomes, in its body and its comment", async () => {
  const sql = await nextRoundMigration();
  for (const door of doors) {
    const answered = uniqueSorted([
      ...returnedOutcomes(functionBody(sql, door.name)),
      ...door.passedThrough,
    ]);
    assert.deepEqual(
      answered,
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

test("the next-round door answers the open door's outcomes and its own two", async () => {
  const sql = await nextRoundMigration();
  const own = returnedOutcomes(
    functionBody(sql, "private.open_autonomous_sourcing_next_persona_cycle"),
  );
  const allowed = new Set<string>([
    ...autonomousSourcingPersonaCycleOpenOutcomes,
    ...autonomousSourcingNextPersonaCycleExtraOutcomes,
  ]);
  for (const outcome of own) {
    assert.ok(
      allowed.has(outcome),
      `${outcome} is an outcome the door may give`,
    );
  }
  for (const outcome of autonomousSourcingNextPersonaCycleExtraOutcomes) {
    assert.ok(own.includes(outcome), `the door answers ${outcome}`);
  }
  assert.ok(
    functionBody(
      sql,
      "private.open_autonomous_sourcing_next_persona_cycle",
    ).includes(
      "return query select opened_record.outcome, opened_record.cycle_id;",
    ),
    "the open door's answer passes through",
  );
});

test("the resume door lifts exactly the domain's pauses", async () => {
  const sql = await nextRoundMigration();
  const body = functionBody(sql, "private.resume_autonomous_sourcing_v2");
  assert.ok(
    body.includes("'member_paused'::text, next_lock, false") &&
      body.includes("settings_record.pause_reason, delegated.lock_version"),
    "the lifted pause is the Member's pause or the stored reason",
  );
  assert.deepEqual(
    [...autonomousSourcingResumeLifted],
    ["member_paused", "queue_full", "low_approval"],
  );
});

test("the helper lists are the domain's lists", async () => {
  const sql = await nextRoundMigration();
  const kind = functionBody(sql, "private.autonomous_sourcing_next_round_kind");
  assert.deepEqual(
    uniqueSorted(
      Array.from(kind.matchAll(/then '([a-z_]+)'/gu), (match) => match[1]!),
    ),
    sorted(autonomousSourcingNextRoundKinds),
    "every kind is an answer of the helper",
  );
  assert.ok(
    kind.includes("else 'not_scheduled' end") &&
      kind.includes(
        "when not coalesce(p_enabled, false) or p_state = 'not_enabled' then 'not_scheduled'",
      ),
    "not_scheduled is the first and the last answer",
  );
  const decision = functionBody(
    sql,
    "private.autonomous_sourcing_hold_decision",
  );
  assert.deepEqual(
    Array.from(decision.matchAll(/then '([a-z_]+)'/gu), (match) => match[1]!),
    [...autonomousSourcingNextRoundHolds],
  );
  const displayed = functionBody(
    sql,
    "private.autonomous_sourcing_displayed_pause",
  );
  const orders = Array.from(
    displayed.matchAll(/array\[([^\]]+)\]::text\[\]/gu),
    (match) =>
      Array.from(match[1]!.matchAll(/'([a-z_]+)'/gu), (word) => word[1]!),
  );
  assert.equal(
    orders.length,
    2,
    "the order is written twice, once for each side",
  );
  for (const order of orders) {
    assert.deepEqual(order, [...autonomousSourcingPauseReasons]);
  }
});

test("the weekly target range is the domain's range everywhere it is written", async () => {
  const sql = await nextRoundMigration();
  const body = functionBody(sql, "private.update_role_weekly_approval_target");
  const [minimum, maximum] = autonomousSourcingWeeklyTargetRange;
  const ranges = Array.from(
    body.matchAll(/between (\d+) and (\d+)/gu),
    (match) => [Number(match[1]), Number(match[2])],
  );
  assert.equal(ranges.length, 2, "the expected and the new target are checked");
  for (const range of ranges) assert.deepEqual(range, [minimum, maximum]);
});

test("a hold is computed and never stored as the pause reason", async () => {
  const sql = await nextRoundMigration();
  const code = sql
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  for (const hold of autonomousSourcingNextRoundHolds) {
    assert.ok(
      !new RegExp(`(?<![a-z_])pause_reason\\s*=\\s*'${hold}'`, "u").test(code),
      `${hold} is not assigned to the pause reason`,
    );
  }
  // The only caller of the helper that stores a pause passes the state read's own condition.
  const stores = Array.from(
    code.matchAll(
      /private\.pause_autonomous_sourcing_role\(\s*p_role_id,\s*([a-z_.]+)/gu,
    ),
    (match) => match[1]!,
  );
  assert.deepEqual(stores, ["state_record.pause_condition"]);
  assert.ok(
    !/update app\.autonomous_sourcing_settings as setting_row set\s+pause_reason = [^n]/u.test(
      functionBody(sql, "private.pause_autonomous_sourcing_by_member"),
    ),
    "the Member's pause door leaves the pause reason alone",
  );
});

test("the cycle gate is replaced whole and reads the hold after the stored pause", async () => {
  const sql = await nextRoundMigration();
  const body = sql.slice(
    sql.indexOf(
      "CREATE OR REPLACE FUNCTION private.autonomous_sourcing_cycle_blocker(",
    ),
  );
  const end = body.indexOf("$function$;", body.indexOf("AS $function$"));
  const gate = body.slice(0, end);
  const order = [
    "if settings_record.role_id is null or not settings_record.enabled then",
    "if settings_record.pause_reason is not null then",
    "private.autonomous_sourcing_next_round_hold(p_role_id)",
    "return 'role_brain_not_approved'",
    "return 'company_brain_missing'",
    "private.client_company_stage_known(role_record.company_id)",
    "return 'seniority_band_missing'",
    "return 'cycle_active'",
    "return 'sourcing_search_active'",
    "return 'monthly_cap_reached'",
    "return 'no_target_companies'",
  ].map((needle) => {
    const at = gate.indexOf(needle);
    assert.notEqual(at, -1, `the gate contains ${needle}`);
    return at;
  });
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
    "the gate keeps its order with the hold after the stored pause",
  );
});

test("the guard reads only the Member's pause under a share lock", async () => {
  const sql = await nextRoundMigration();
  const body = functionBody(
    sql,
    "private.refuse_member_paused_autonomous_sourcing_cycle",
  );
  assert.ok(body.includes("member_paused_at"));
  assert.ok(body.includes("for share"));
  assert.ok(body.includes("errcode = '55000'"));
  for (const forbidden of [
    "weekly_approval_target",
    "new.trigger",
    "approved",
  ]) {
    assert.ok(!body.includes(forbidden), `the guard never reads ${forbidden}`);
  }
  assert.ok(
    sql.includes(
      "create trigger autonomous_sourcing_cycles_member_pause_guard\n  before insert on app.autonomous_sourcing_cycles\n  for each row execute function private.refuse_member_paused_autonomous_sourcing_cycle();",
    ),
    "the trigger is a before insert row trigger",
  );
});

test("the persona visit opens nothing and the sweep list leaves held Roles in", async () => {
  const sql = await nextRoundMigration();
  const visit = functionBody(
    sql,
    "private.advance_autonomous_sourcing_persona_role",
  );
  assert.ok(!visit.includes("private.open_autonomous_sourcing_persona_cycle("));
  assert.ok(!visit.includes("insert into app.outbox_events"));
  const list = functionBody(
    sql,
    "private.list_autonomous_sourcing_persona_roles_to_advance",
  );
  assert.ok(list.includes("persona_mode = 'role_personas'"));
  assert.ok(!list.includes("next_round_hold"));
});

test("the migration leaves the per-company list and the start list as the earlier layers made them", async () => {
  const sql = await nextRoundMigration();
  for (const name of [
    "private.list_autonomous_sourcing_roles_to_advance",
    "private.list_autonomous_sourcing_role_starts_to_open",
    "private.advance_autonomous_sourcing_role_v2",
  ]) {
    assert.ok(
      !new RegExp(`function ${name}\\(`, "u").test(sql),
      `${name} is not created or replaced`,
    );
  }
});

test("the persona advance event the helper writes is the contract's, with its envelope's keys", async () => {
  const sql = await nextRoundMigration();
  const body = functionBody(
    sql,
    "private.request_autonomous_sourcing_persona_advance",
  );
  assert.ok(
    body.includes(`'${autonomousSourcingPersonaAdvanceRequestedEventName}'`),
  );
  const keys = Array.from(
    body
      .slice(body.indexOf("jsonb_build_object("))
      .matchAll(/'([A-Za-z]+)',/gu),
    (match) => match[1]!,
  ).slice(0, 8);
  assert.deepEqual(sorted(keys), [
    "candidacyId",
    "causationId",
    "companyId",
    "correlationId",
    "outboxEventId",
    "recordId",
    "roleId",
    "schemaVersion",
  ]);
  assert.ok(
    body.includes("'autonomous-sourcing-persona-advance.requested.v1:'"),
    "the idempotency key names the event and the row",
  );
});

test("the web and worker doors are the only grants", async () => {
  const sql = await nextRoundMigration();
  const granted = (runtime: string): readonly string[] =>
    Array.from(
      sql.matchAll(
        new RegExp(
          `grant execute on function((?:(?!grant execute)[\\s\\S])*?)to ${runtime};`,
          "gu",
        ),
      ),
    ).flatMap((match) =>
      Array.from(
        match[1]!.matchAll(/private\.([a-z_0-9]+)\(/gu),
        (name) => name[1]!,
      ),
    );
  assert.deepEqual(sorted(granted("provena_worker")), [
    "advance_autonomous_sourcing_persona_role",
    "list_autonomous_sourcing_persona_roles_to_advance",
    "open_autonomous_sourcing_next_persona_cycle",
  ]);
  assert.deepEqual(sorted(granted("provena_web")), [
    "load_autonomous_sourcing_advance_v3",
    "load_autonomous_sourcing_role_summary",
    "load_autonomous_sourcing_week_rule",
    "pause_autonomous_sourcing_by_member",
    "request_autonomous_sourcing_extra_round",
    "resume_autonomous_sourcing_v2",
    "update_role_weekly_approval_target",
  ]);
});
