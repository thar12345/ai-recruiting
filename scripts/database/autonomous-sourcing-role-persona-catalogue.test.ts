import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingPersonaRunBeginOutcomes,
  autonomousSourcingPersonaRunCompleteOutcomes,
  autonomousSourcingPersonaRunFailOutcomes,
  autonomousSourcingPersonaRunFailureReasons,
  autonomousSourcingPersonaRunStatuses,
  autonomousSourcingPersonaRunTriggers,
  autonomousSourcingRolePersonaCompanyKinds,
  autonomousSourcingRolePersonaCounters,
  autonomousSourcingRolePersonaEducationLevels,
  autonomousSourcingRolePersonaLimits,
  autonomousSourcingRolePersonaLoadOutcomes,
  autonomousSourcingRolePersonaRetireReasons,
  autonomousSourcingRolePersonaSchemaVersion,
  autonomousSourcingRolePersonaStatuses,
  autonomousSourcingRolePersonaVersionOrigins,
  findAutonomousSourcingPolicySetting,
} from "@provena/domain";

/**
 * PRO-783. The Role persona store's vocabulary, limits and ceilings are written in the domain package
 * and again in the CHECKs, helpers and doors of its migration. Nothing generates one from the other,
 * so this test reads the newest migration that defines each and fails when it differs from the domain
 * value. A new status, reason or outcome, or a new limit, extends both together.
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

/** The quoted words of the parenthesised list that follows `anchor`. */
function literalsAfter(sql: string, anchor: string): readonly string[] {
  const start = sql.indexOf(anchor);
  assert.notEqual(start, -1, `${anchor} is present`);
  const open = sql.indexOf("(", start + anchor.length - 1);
  const close = sql.indexOf(")", open);
  return Array.from(
    sql.slice(open, close).matchAll(/'([a-z_]+)'/gu),
    (match) => match[1]!,
  );
}

/** The text of one function: from its create statement to the end of its body. */
function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`create function ${name}(`);
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("as $function$", start));
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

/** The text of one table: from its create statement to its closing parenthesis. */
function tableBody(sql: string, table: string): string {
  const start = sql.indexOf(`create table app.${table} (`);
  assert.notEqual(start, -1, `${table} is created`);
  return sql.slice(start, sql.indexOf("\n);", start));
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

/** The largest value the policy catalogue allows for an integer setting. */
function integerMaximum(key: string): number {
  const setting = findAutonomousSourcingPolicySetting(key);
  if (setting?.kind !== "integer") {
    throw new Error(
      `${key} is not an integer setting of the policy catalogue.`,
    );
  }
  return setting.maximum;
}

const migration = () =>
  newestMigrationContaining(
    "create table app.autonomous_sourcing_persona_runs",
  );

const doors = {
  begin: {
    name: "private.begin_autonomous_sourcing_persona_run",
    signature:
      "private.begin_autonomous_sourcing_persona_run(uuid, uuid, text, uuid, uuid, uuid, uuid)",
  },
  complete: {
    name: "private.complete_autonomous_sourcing_persona_run",
    signature:
      "private.complete_autonomous_sourcing_persona_run(uuid, uuid, jsonb, uuid[], uuid[], uuid)",
  },
  fail: {
    name: "private.fail_autonomous_sourcing_persona_run",
    signature: "private.fail_autonomous_sourcing_persona_run(uuid, text, uuid)",
  },
  load: {
    name: "private.load_autonomous_sourcing_role_personas",
    signature:
      "private.load_autonomous_sourcing_role_personas(uuid, uuid, uuid)",
  },
} as const;

test("a run has exactly the domain's statuses, triggers and failure reasons, in order", async () => {
  const sql = await migration();
  assert.deepEqual(
    literalsAfter(
      sql,
      "autonomous_sourcing_persona_runs_status_check check (\n    status in (",
    ),
    [...autonomousSourcingPersonaRunStatuses],
  );
  assert.deepEqual(
    literalsAfter(
      sql,
      "autonomous_sourcing_persona_runs_trigger_check check (\n    trigger in (",
    ),
    [...autonomousSourcingPersonaRunTriggers],
  );
});

/**
 * The failure reasons only the persona writer's finish helper writes (PRO-784). The store's own fail
 * door never accepts them.
 */
const writerOnlyFailureReasons = ["cycle_ended", "completion_refused"];

test("the newest failure reason check has exactly the domain's failure reasons, in order", async () => {
  const sql = await newestMigrationContaining(
    "add constraint autonomous_sourcing_persona_runs_failure_reason_check check (",
  );
  assert.deepEqual(
    literalsAfter(
      sql,
      "add constraint autonomous_sourcing_persona_runs_failure_reason_check check (\n    failure_reason is null or failure_reason in (",
    ),
    [...autonomousSourcingPersonaRunFailureReasons],
  );
});

test("the fail door accepts the domain's failure reasons except the writer's own", async () => {
  const sql = await migration();
  const body = functionBody(sql, doors.fail.name);
  assert.deepEqual(
    literalsAfter(body, "p_failure_reason not in ("),
    autonomousSourcingPersonaRunFailureReasons.filter(
      (reason) => !writerOnlyFailureReasons.includes(reason),
    ),
  );
});

test("the one-open-run rule names the domain's writing status", async () => {
  const sql = await migration();
  assert.ok(
    sql.includes("case when status = 'writing' then role_id end"),
    "the generated column holds the Role while a run is writing",
  );
  assert.equal(autonomousSourcingPersonaRunStatuses[0], "writing");
});

test("a persona has exactly the domain's statuses and retire reasons, in order", async () => {
  const sql = await migration();
  assert.deepEqual(
    literalsAfter(
      sql,
      "autonomous_sourcing_role_personas_status_check check (\n    status in (",
    ),
    [...autonomousSourcingRolePersonaStatuses],
  );
  assert.deepEqual(
    literalsAfter(
      sql,
      "autonomous_sourcing_role_personas_retired_reason_check check (\n    retired_reason is null or retired_reason in (",
    ),
    [...autonomousSourcingRolePersonaRetireReasons],
  );
});

test("a persona carries one counter column for each of the domain's counters", async () => {
  const sql = await migration();
  const table = tableBody(sql, "autonomous_sourcing_role_personas");
  const columns = Array.from(
    table.matchAll(/^ {2}([a-z_]+)_count integer not null default 0,$/gmu),
    (match) => match[1]!,
  );
  assert.deepEqual(
    columns,
    autonomousSourcingRolePersonaCounters.map((counter) =>
      counter.replace(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`),
    ),
  );
});

test("a version has exactly the domain's origins, schema version and line limits", async () => {
  const sql = await migration();
  assert.deepEqual(
    literalsAfter(
      sql,
      "autonomous_sourcing_role_persona_versions_origin_check check (\n    origin in (",
    ),
    [...autonomousSourcingRolePersonaVersionOrigins],
  );
  assert.ok(
    sql.includes(
      `autonomous_sourcing_role_persona_versions_schema_check check (schema_version = ${String(autonomousSourcingRolePersonaSchemaVersion)})`,
    ),
    "the version check names the domain's schema version",
  );
  assert.ok(
    sql.includes(
      `line_is_valid(label, ${String(autonomousSourcingRolePersonaLimits.labelLength)})`,
    ),
    "the label limit is the domain's",
  );
  assert.ok(
    sql.includes(
      `line_is_valid(rationale, ${String(autonomousSourcingRolePersonaLimits.rationaleLength)})`,
    ),
    "the rationale limit is the domain's",
  );
});

test("a company row has exactly the domain's kinds, and a table check admits the policy's most employers", async () => {
  const sql = await migration();
  assert.deepEqual(
    literalsAfter(
      sql,
      "autonomous_sourcing_role_persona_companies_kind_check check (\n    kind in (",
    ),
    [...autonomousSourcingRolePersonaCompanyKinds],
  );
  const employers = integerMaximum("persona_source_companies_max");
  assert.ok(
    sql.includes(`spec_is_valid(spec_json, ${String(employers)})`),
    "the version's spec check admits the policy ceiling of employers",
  );
  assert.ok(
    sql.includes(`ordinal between 0 and ${String(employers - 1)}`),
    "a company position runs up to the ceiling",
  );
});

test("the SQL spec check names the domain's education levels and the closed employment values", async () => {
  const sql = await migration();
  const body = functionBody(
    sql,
    "private.autonomous_sourcing_role_persona_spec_is_valid",
  );
  assert.deepEqual(
    literalsAfter(body, "(p_spec ->> 'educationLevel') not in ("),
    [...autonomousSourcingRolePersonaEducationLevels],
  );
  assert.deepEqual(literalsAfter(body, "(p_spec ->> 'employment') not in ("), [
    "current",
    "former",
    "either",
  ]);
});

test("the SQL limits are the domain's limits, except the word count only code can make", async () => {
  const sql = await migration();
  const body = functionBody(
    sql,
    "private.autonomous_sourcing_role_persona_limits",
  );
  const sqlLimits = Object.fromEntries(
    Array.from(
      body.matchAll(/\('([A-Za-z]+)', (\d+)\)/gu),
      (match) => [match[1]!, Number(match[2])] as const,
    ),
  );
  const { titleWordsMaximum, ...checkable } =
    autonomousSourcingRolePersonaLimits;
  assert.equal(
    titleWordsMaximum,
    6,
    "titleWordsMaximum is the one limit only code can check",
  );
  assert.deepEqual(sqlLimits, checkable);
});

test("each door answers exactly the domain's outcomes, and its comment lists them", async () => {
  const sql = await migration();
  const expected = {
    begin: autonomousSourcingPersonaRunBeginOutcomes,
    complete: autonomousSourcingPersonaRunCompleteOutcomes,
    fail: autonomousSourcingPersonaRunFailOutcomes,
    load: autonomousSourcingRolePersonaLoadOutcomes,
  } as const;
  for (const [name, door] of Object.entries(doors) as ReadonlyArray<
    [keyof typeof doors, (typeof doors)[keyof typeof doors]]
  >) {
    const outcomes = [...expected[name]];
    assert.deepEqual(
      [...returnedOutcomes(functionBody(sql, door.name))].sort(),
      [...outcomes].sort(),
      `the ${name} door returns the domain's outcomes`,
    );
    assert.deepEqual(
      commentedOutcomes(sql, door.signature),
      outcomes,
      `the ${name} door's comment lists them in order`,
    );
  }
});

test("the complete door's write ceiling is the policy maximum of personas of a Role", async () => {
  const sql = await migration();
  const maximum = integerMaximum("personas_per_role_max");
  assert.ok(
    functionBody(sql, doors.complete.name).includes(
      `jsonb_array_length(p_writes) > ${String(maximum)}`,
    ),
    "the door refuses more writes than the policy ever allows",
  );
});
