import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingCycleRolePersonaPlanStatuses,
  autonomousSourcingPersonaSearchCompanySkipReasons,
  autonomousSourcingPersonaSearchFailureReasons,
  autonomousSourcingPersonaSearchPlanLimits,
  autonomousSourcingPersonaSearchPlanLoadOutcomes,
  autonomousSourcingPersonaSearchPlanRefusals,
  autonomousSourcingPersonaSearchPlanSaveOutcomes,
  autonomousSourcingPersonaSearchPlanStops,
  autonomousSourcingPersonaSearchScopes,
  autonomousSourcingPersonaSearchStatuses,
  autonomousSourcingPersonaSearchVariantKinds,
} from "@provena/domain";

/**
 * PRO-787. The persona search plan's vocabulary is written in the domain package and again in the
 * CHECKs, helpers and doors of its migration. Nothing generates one from the other, so this test reads
 * the newest migration that defines each and fails when it differs from the domain value. A new status,
 * reason, refusal or outcome extends both together. It also fails when the Role's in-flight reserve,
 * which the migration replaces whole, loses a term the body before it had.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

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

const migration = () =>
  newestMigrationContaining(
    "create table app.autonomous_sourcing_persona_searches",
  );

const doors = {
  load: {
    name: "private.load_autonomous_sourcing_persona_search_plan_inputs",
    signature:
      "private.load_autonomous_sourcing_persona_search_plan_inputs(uuid)",
  },
  save: {
    name: "private.plan_autonomous_sourcing_persona_searches",
    signature:
      "private.plan_autonomous_sourcing_persona_searches(uuid, jsonb, uuid)",
  },
} as const;

test("a search has exactly the domain's scopes, variant kinds and statuses, in order", async () => {
  const sql = await migration();
  assert.deepEqual(literalsAfter(sql, "scope in ("), [
    ...autonomousSourcingPersonaSearchScopes,
  ]);
  assert.deepEqual(literalsAfter(sql, "variant_kind in ("), [
    ...autonomousSourcingPersonaSearchVariantKinds,
  ]);
  assert.deepEqual(
    literalsAfter(
      sql,
      "autonomous_sourcing_persona_searches_status_check check (\n    status in (",
    ),
    [...autonomousSourcingPersonaSearchStatuses],
  );
});

test("a search's failure reasons are the per-company search's latest list and persona_retired", async () => {
  const sql = await migration();
  const reasons = literalsAfter(
    sql,
    "autonomous_sourcing_persona_searches_failure_reason_check check (\n    failure_reason is null or failure_reason in (",
  );
  assert.deepEqual(reasons, [...autonomousSourcingPersonaSearchFailureReasons]);
  const perCompany = await newestMigrationContaining(
    "add constraint autonomous_sourcing_searches_failure_reason_check check (",
  );
  assert.deepEqual(
    literalsAfter(
      perCompany,
      "add constraint autonomous_sourcing_searches_failure_reason_check check (\n    failure_reason is null or failure_reason in (",
    ),
    reasons.slice(0, -1),
  );
  assert.equal(reasons.at(-1), "persona_retired");
});

test("a persona of a plan has exactly the domain's plan statuses, in order", async () => {
  const sql = await migration();
  assert.deepEqual(
    literalsAfter(
      sql,
      "autonomous_sourcing_cycle_role_personas_status_check check (\n    plan_status in (",
    ),
    [...autonomousSourcingCycleRolePersonaPlanStatuses],
  );
});

test("the cycle's stop check, the shape check and the domain agree on the plan's stops", async () => {
  const sql = await migration();
  assert.deepEqual(literalsAfter(sql, "persona_search_plan_stop in ("), [
    ...autonomousSourcingPersonaSearchPlanStops,
  ]);
  assert.deepEqual(
    literalsAfter(
      functionBody(
        sql,
        "private.autonomous_sourcing_persona_search_plan_is_valid",
      ),
      "(p_plan ->> 'stopReason') not in (",
    ),
    [...autonomousSourcingPersonaSearchPlanStops],
  );
});

test("the load door answers exactly the domain's load outcomes", async () => {
  const sql = await migration();
  const body = functionBody(sql, doors.load.name);
  assert.deepEqual(
    [...returnedOutcomes(body)].sort(),
    [...autonomousSourcingPersonaSearchPlanLoadOutcomes].sort(),
  );
  assert.deepEqual(
    [...commentedOutcomes(sql, doors.load.signature)].sort(),
    [...autonomousSourcingPersonaSearchPlanLoadOutcomes].sort(),
  );
});

test("the save door answers exactly the domain's save outcomes", async () => {
  const sql = await migration();
  const body = functionBody(sql, doors.save.name);
  assert.deepEqual(
    [...returnedOutcomes(body)].sort(),
    [...autonomousSourcingPersonaSearchPlanSaveOutcomes].sort(),
  );
  assert.deepEqual(
    [...commentedOutcomes(sql, doors.save.signature)].sort(),
    [...autonomousSourcingPersonaSearchPlanSaveOutcomes].sort(),
  );
});

test("the refusal check names exactly the domain's refusals", async () => {
  const sql = await migration();
  const body = functionBody(
    sql,
    "private.autonomous_sourcing_persona_search_plan_refusal",
  );
  assert.deepEqual(
    Array.from(
      body.matchAll(/return '([a-z_]+)';/gu),
      (match) => match[1]!,
    ).sort(),
    [...autonomousSourcingPersonaSearchPlanRefusals].sort(),
  );
});

test("the skip helper names exactly the domain's company skip reasons, in order", async () => {
  const sql = await migration();
  const body = functionBody(
    sql,
    "private.autonomous_sourcing_persona_search_company_skip",
  );
  const reasons = Array.from(
    new Set(
      Array.from(
        body.matchAll(
          /(?:return|then|else) (?:case when [^']*? then )?'([a-z_]+)'/gu,
        ),
        (match) => match[1]!,
      ),
    ),
  );
  assert.deepEqual(reasons, [
    ...autonomousSourcingPersonaSearchCompanySkipReasons,
  ]);
});

test("the shape check holds the domain's ceilings of a plan", async () => {
  const sql = await migration();
  const body = functionBody(
    sql,
    "private.autonomous_sourcing_persona_search_plan_is_valid",
  );
  assert.ok(
    body.includes(
      `jsonb_array_length(p_plan -> 'personas') > ${autonomousSourcingPersonaSearchPlanLimits.personasMaximum}`,
    ),
  );
  assert.ok(
    body.includes(
      `jsonb_array_length(p_plan -> 'searches') > ${autonomousSourcingPersonaSearchPlanLimits.rowsMaximum}`,
    ),
  );
});

test("the replaced in-flight reserve keeps every term of the body before it and adds the persona searches", async () => {
  const definitions = await migrationsContaining(
    "create or replace function private.autonomous_sourcing_role_inflight_micro_usd(",
  );
  assert.ok(definitions.length >= 2, "the helper is replaced after the writer");
  const bodyOf = (sql: string) => {
    const start = sql.indexOf(
      "create or replace function private.autonomous_sourcing_role_inflight_micro_usd(",
    );
    return sql.slice(
      start,
      sql.indexOf("$function$;", sql.indexOf("as $function$", start)),
    );
  };
  const newest = bodyOf(definitions[0]!);
  const before = bodyOf(definitions[1]!);
  const terms = (body: string) =>
    new Set(
      Array.from(
        body.matchAll(/(?:app\.[a-z_]+|private\.[a-z_]+\()/gu),
        (match) => match[0],
      ),
    );
  assert.ok(terms(before).size >= 10, "the earlier body has its terms");
  for (const term of terms(before)) {
    assert.ok(newest.includes(term), `the newest body keeps ${term}`);
  }
  assert.ok(newest.includes("app.autonomous_sourcing_persona_searches"));
  assert.ok(
    newest.includes("persona_search.status = 'dispatched'") &&
      newest.includes("persona_search.reserve_micro_usd"),
    "a dispatched persona search adds its reserve",
  );
  assert.ok(
    newest.includes("app.autonomous_sourcing_persona_runs"),
    "the persona writer's term is kept",
  );
});
