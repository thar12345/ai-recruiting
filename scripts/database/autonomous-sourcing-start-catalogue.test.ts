import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingBriefMissingParts,
  autonomousSourcingEnrolOutcomes,
  autonomousSourcingMemberStartOutcomes,
  autonomousSourcingStartAttemptOutcomes,
  autonomousSourcingStartEndReasons,
  autonomousSourcingStartKinds,
  autonomousSourcingStartRecordOutcomes,
  autonomousSourcingStartStateOutcomes,
  autonomousSourcingStartStatuses,
  autonomousSourcingStartWaits,
} from "@provena/domain";

/**
 * PRO-790. The automatic start's vocabulary is written in the domain package and again in the table
 * and doors of its migration. Nothing generates one from the other, so this test reads the migration
 * and fails when a check, a door's outcomes or a list differs from the domain value. It also fails
 * when the start core stops calling the helpers the Beta switch calls, when the build gate stops being
 * what refuses a start, when the market tracking is no longer the core's last call, when the waits
 * helper stops using the helpers the gates use, and when a door names the per-company open door or the
 * Beta switch, which a role_personas Role must never reach.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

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
    "create table app.autonomous_sourcing_role_starts (",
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
const uniqueSorted = (values: readonly string[]) =>
  sorted([...new Set(values)]);

const doors = {
  enrol: {
    domain: autonomousSourcingEnrolOutcomes,
    name: "private.enrol_autonomous_sourcing_role",
    signature: "private.enrol_autonomous_sourcing_role(uuid, uuid)",
  },
  member: {
    domain: autonomousSourcingMemberStartOutcomes,
    name: "private.start_autonomous_sourcing_role_personas",
    signature:
      "private.start_autonomous_sourcing_role_personas(uuid, uuid, uuid, bigint, uuid, uuid)",
  },
  record: {
    domain: autonomousSourcingStartRecordOutcomes,
    name: "private.record_autonomous_sourcing_role_start_attempt",
    signature:
      "private.record_autonomous_sourcing_role_start_attempt(uuid, text, uuid, text[], uuid)",
  },
  state: {
    domain: autonomousSourcingStartStateOutcomes,
    name: "private.load_autonomous_sourcing_start_state",
    signature:
      "private.load_autonomous_sourcing_start_state(uuid, uuid, uuid[])",
  },
} as const;

const coreName = "private.start_autonomous_sourcing_role_personas_core";
const wholeCoreSignature =
  "private.start_autonomous_sourcing_role_personas_core(uuid, uuid, text, uuid, uuid, uuid, uuid)";

test("every door answers exactly the domain's outcomes, in its body and its comment", async () => {
  const sql = await migration();
  const coreBody = functionBody(sql, coreName);
  const coreOutcomes = returnedOutcomes(coreBody);
  // The enrol and the Member doors pass the core's answer through: a started Role and the codes of the
  // build gate it refuses with, which the core lists once.
  const gateRefusals = literalsAfter(coreBody, "if refusal not in (");
  assert.deepEqual(sorted(gateRefusals), [
    "company_brain_missing",
    "monthly_cap_reached",
    "role_brain_not_approved",
    "role_inactive",
    "seniority_band_missing",
  ]);
  assert.deepEqual(coreOutcomes, ["started"]);
  const passedThrough = [...coreOutcomes, ...gateRefusals];
  for (const door of Object.values(doors)) {
    const own = returnedOutcomes(functionBody(sql, door.name));
    const answered =
      door === doors.enrol || door === doors.member
        ? uniqueSorted([...own, ...passedThrough])
        : uniqueSorted(own);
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

test("the start table's checks are the domain's lists", async () => {
  const sql = await migration();
  assert.deepEqual(literalsAfter(sql, "start_kind in ("), [
    ...autonomousSourcingStartKinds,
  ]);
  const status = sql.slice(
    sql.indexOf("autonomous_sourcing_role_starts_status_check"),
  );
  assert.deepEqual(literalsAfter(status, "status in ("), [
    ...autonomousSourcingStartStatuses,
  ]);
  const endReason = sql.slice(
    sql.indexOf("autonomous_sourcing_role_starts_end_reason_check"),
  );
  assert.deepEqual(literalsAfter(endReason, "end_reason in ("), [
    ...autonomousSourcingStartEndReasons,
  ]);
  const lastOutcome = sql.slice(
    sql.indexOf("autonomous_sourcing_role_starts_last_outcome_check"),
  );
  assert.deepEqual(literalsAfter(lastOutcome, "last_outcome in ("), [
    ...autonomousSourcingStartAttemptOutcomes,
  ]);
  const missing = sql.slice(
    sql.indexOf("autonomous_sourcing_role_starts_missing_check"),
  );
  assert.deepEqual(literalsAfter(missing, "last_missing_parts <@ array["), [
    ...autonomousSourcingBriefMissingParts,
  ]);
});

test("the record door accepts the domain's attempt outcomes and the brief's missing parts", async () => {
  const body = functionBody(await migration(), doors.record.name);
  assert.deepEqual(literalsAfter(body, "or p_attempt_outcome not in ("), [
    ...autonomousSourcingStartAttemptOutcomes,
  ]);
  assert.deepEqual(literalsAfter(body, "or not settled_parts <@ array["), [
    ...autonomousSourcingBriefMissingParts,
  ]);
  assert.ok(
    body.includes(
      "elsif p_attempt_outcome in ('not_enabled', 'not_role_personas', 'role_not_found') then",
    ),
    "a start is cancelled only for these three answers",
  );
  assert.ok(
    body.includes("settled_end_reason := p_attempt_outcome;"),
    "a cancelled start's end reason is the answer",
  );
  assert.ok(
    body.includes("settled_end_reason := 'cycle_active';"),
    "a superseded start's end reason is cycle_active",
  );
  assert.ok(
    body.includes(
      "job_run_row.job_type = 'run-autonomous-sourcing-persona-cycle-v1'",
    ) && body.includes("job_run_row.idempotency_key = p_start_id::text"),
    "a round opened under the start's key settles it opened",
  );
});

test("the waits helper returns the domain's waits, in order, except the one the application adds", async () => {
  const body = functionBody(
    await migration(),
    "private.autonomous_sourcing_start_waits",
  );
  const appended = Array.from(
    body.matchAll(/waits := waits \|\| '([a-z_]+)'::text;/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(
    appended,
    autonomousSourcingStartWaits.filter(
      (wait) => wait !== "role_title_screened",
    ),
  );
});

test("the waits helper uses the helpers and predicates the gates use", async () => {
  const sql = await migration();
  const body = functionBody(sql, "private.autonomous_sourcing_start_waits");
  for (const helper of [
    "private.client_company_stage_known(",
    "private.autonomous_sourcing_month_spend_micro_usd(",
    "private.exa_variant_price_micro_usd(",
    "private.is_search_run_source(",
    "private.autonomous_sourcing_targets_awaiting_stage(",
    "private.autonomous_sourcing_market_candidates(",
    "private.autonomous_sourcing_target_is_excluded(",
    "private.autonomous_sourcing_company_text(",
    "private.current_autonomous_sourcing_policy(",
  ]) {
    assert.ok(body.includes(helper), `the waits helper calls ${helper}`);
  }
  // The cycle gate's own body is read at migration time: the reliance check fails the migration when
  // the gate stops containing a helper the waits helper copies its parts from.
  const reliance = sql.slice(
    sql.indexOf(
      "private.autonomous_sourcing_cycle_blocker(uuid)'::pg_catalog.regprocedure",
    ),
  );
  for (const needle of [
    "private.client_company_stage_known(",
    "private.is_search_run_source(",
    "private.autonomous_sourcing_month_spend_micro_usd(",
    "private.autonomous_sourcing_targets_awaiting_stage(",
    "private.autonomous_sourcing_market_candidates(",
  ]) {
    assert.ok(
      reliance.includes(`'${needle}'`),
      `the reliance check pins ${needle} in the cycle gate`,
    );
  }
});

test("the start core is refused by the build gate and calls the helpers the Beta switch calls", async () => {
  const body = functionBody(await migration(), coreName);
  const positions = [
    "private.autonomous_sourcing_target_list_build_blocker(",
    "private.record_autonomous_sourcing_client_exclusion(",
    "private.queue_autonomous_sourcing_target_list_build(",
    "private.track_autonomous_sourcing_market_targets(",
  ].map((call) => {
    const at = body.indexOf(call);
    assert.notEqual(at, -1, `the core calls ${call}`);
    return at;
  });
  assert.deepEqual(
    positions,
    [...positions].sort((a, b) => a - b),
    "the gate comes first and the market tracking last",
  );
  assert.ok(
    body.includes(
      "p_role_id, 'switch_on', p_member_id, p_correlation_id, false)",
    ),
    "the build is queued without the flag that opens a per-company cycle",
  );
  const afterMarket = body.slice(
    body.indexOf("private.track_autonomous_sourcing_market_targets("),
  );
  assert.ok(
    !/\b(?:insert into|update|delete from|for update|for share|for no key update)\b/u.test(
      afterMarket,
    ),
    "nothing is written or locked after the market tracking",
  );
  assert.ok(
    body.includes(
      "raise exception using errcode = 'PA790', message = refusal;",
    ) && body.includes("exception when sqlstate 'PA790' then"),
    "a refusal undoes the settings write in its own block",
  );
});

test("no door or helper names the per-company open door or the Beta switch", async () => {
  const sql = await migration();
  for (const name of [
    "private.autonomous_sourcing_start_waits",
    coreName,
    "private.list_autonomous_sourcing_roles_to_enrol",
    ...Object.values(doors).map((door) => door.name),
    "private.list_autonomous_sourcing_role_starts_to_open",
  ]) {
    const body = functionBody(sql, name);
    assert.ok(
      !body.includes("private.open_autonomous_sourcing_cycle("),
      `${name} does not open a per-company cycle`,
    );
    assert.ok(
      !body.includes("private.set_autonomous_sourcing("),
      `${name} does not call the Beta switch`,
    );
  }
  assert.ok(wholeCoreSignature.startsWith(coreName));
});

test("the enrol door takes its locks without waiting and never locks the settings row", async () => {
  const body = functionBody(await migration(), doors.enrol.name);
  assert.equal(body.match(/skip locked/gu)?.length, 4);
  assert.ok(!/for update\b/u.test(body), "no row is locked for update");
  assert.ok(
    body.indexOf("has_settings") >
      body.indexOf("for no key update skip locked"),
    "the settings row is looked at only after the Role lock",
  );
});
