import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingCycleRolePersonaPlanStatuses,
  autonomousSourcingPersonaSearchClaimOutcomes,
  autonomousSourcingPersonaSearchCodeCheckReasons,
  autonomousSourcingPersonaSearchCompanySkipReasons,
  autonomousSourcingPersonaSearchDispatchOutcomes,
  autonomousSourcingPersonaSearchDropCountKeys,
  autonomousSourcingPersonaSearchFailureReasons,
  autonomousSourcingPersonaSearchFilterCountKeys,
  autonomousSourcingPersonaSearchPlanLimits,
  autonomousSourcingPersonaSearchPlanLoadOutcomes,
  autonomousSourcingPersonaSearchPlanRefusals,
  autonomousSourcingPersonaSearchPlanSaveOutcomes,
  autonomousSourcingPersonaSearchPlanStops,
  autonomousSourcingPersonaSearchPersistOutcomes,
  autonomousSourcingPersonaSearchScopes,
  autonomousSourcingPersonaSearchSettleOutcomes,
  autonomousSourcingPersonaSearchStatuses,
  autonomousSourcingPersonaSearchVariantKinds,
} from "@provena/domain";

/**
 * PRO-787. The persona search plan's vocabulary is written in the domain package and again in the
 * CHECKs, helpers and doors of its migration. Nothing generates one from the other, so this test reads
 * the newest migration that defines each and fails when it differs from the domain value. A new status,
 * reason, refusal or outcome extends both together. It also fails when the Role's in-flight reserve,
 * which the migration replaces whole, loses a term the body before it had.
 *
 * PRO-788 adds the vocabulary of running a search: the failure reason it appends, the four doors'
 * outcomes, the drop counts and the code check's reasons. It also fails when the cycle's spend helper,
 * replaced whole again, loses a term of the body before it.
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

/** The migration that lets a persona search be sent (PRO-788). */
const runMigration = () =>
  newestMigrationContaining(
    "create function private.claim_autonomous_sourcing_persona_search(",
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

test("a search's failure reasons are the per-company search's latest list, persona_retired and company_dropped", async () => {
  const sql = await migration();
  const reasons = literalsAfter(
    sql,
    "autonomous_sourcing_persona_searches_failure_reason_check check (\n    failure_reason is null or failure_reason in (",
  );
  // The plan's own check stops at persona_retired; the run's check, which replaces it, ends with the
  // company the stage rule dropped after the plan was saved.
  assert.deepEqual(reasons, [
    ...autonomousSourcingPersonaSearchFailureReasons.slice(0, -1),
  ]);
  const run = await runMigration();
  assert.deepEqual(
    literalsAfter(
      run,
      "add constraint autonomous_sourcing_persona_searches_failure_reason_check check (\n    failure_reason is null or failure_reason in (",
    ),
    [...autonomousSourcingPersonaSearchFailureReasons],
  );
  const perCompany = await newestMigrationContaining(
    "add constraint autonomous_sourcing_searches_failure_reason_check check (",
  );
  assert.deepEqual(
    literalsAfter(
      perCompany,
      "add constraint autonomous_sourcing_searches_failure_reason_check check (\n    failure_reason is null or failure_reason in (",
    ),
    autonomousSourcingPersonaSearchFailureReasons.slice(0, -2),
  );
  assert.deepEqual(autonomousSourcingPersonaSearchFailureReasons.slice(-2), [
    "persona_retired",
    "company_dropped",
  ]);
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

// ---------------------------------------------------------------------------
// PRO-788: running a search
// ---------------------------------------------------------------------------

const runDoors = {
  claim: {
    domain: autonomousSourcingPersonaSearchClaimOutcomes,
    name: "private.claim_autonomous_sourcing_persona_search",
    signature: "private.claim_autonomous_sourcing_persona_search(uuid)",
  },
  mark: {
    domain: autonomousSourcingPersonaSearchDispatchOutcomes,
    name: "private.mark_autonomous_sourcing_persona_search_dispatched",
    signature:
      "private.mark_autonomous_sourcing_persona_search_dispatched(uuid, text)",
  },
  persist: {
    domain: autonomousSourcingPersonaSearchPersistOutcomes,
    name: "private.persist_autonomous_sourcing_persona_results",
    signature:
      "private.persist_autonomous_sourcing_persona_results(uuid, uuid, uuid, jsonb, bigint, boolean, integer, jsonb)",
  },
  settle: {
    domain: autonomousSourcingPersonaSearchSettleOutcomes,
    name: "private.settle_autonomous_sourcing_persona_search",
    signature:
      "private.settle_autonomous_sourcing_persona_search(uuid, text, bigint, boolean, text)",
  },
} as const;

/** Every quoted word of the first expression of each `return query select` of a door's body. */
function answeredOutcomes(body: string): ReadonlySet<string> {
  const outcomes = new Set<string>();
  for (const statement of body.matchAll(
    /return query select\s+([^;]*?)(?:,|;)/gu,
  )) {
    for (const word of statement[1]!.matchAll(/'([a-z_]+)'/gu)) {
      outcomes.add(word[1]!);
    }
  }
  return outcomes;
}

/** The words the blocker helper returns, which the claim and dispatch doors answer with. */
function blockerOutcomes(sql: string): readonly string[] {
  const body = functionBody(
    sql,
    "private.autonomous_sourcing_persona_search_blocker",
  );
  return Array.from(
    new Set(Array.from(body.matchAll(/return '([a-z_]+)';/gu), (m) => m[1]!)),
  );
}

test("each door that runs a search answers exactly the domain's outcomes, in its body and its comment", async () => {
  const sql = await runMigration();
  const blockers = blockerOutcomes(sql);
  for (const door of Object.values(runDoors)) {
    const body = functionBody(sql, door.name);
    const answered = new Set(answeredOutcomes(body));
    // The claim and dispatch doors hand a blocker's word on as a variable.
    if (/return query select blocker,/u.test(body)) {
      for (const word of blockers) answered.add(word);
    }
    assert.deepEqual(
      [...answered].sort(),
      [...door.domain].sort(),
      `${door.name} answers its outcomes`,
    );
    assert.deepEqual(
      [...commentedOutcomes(sql, door.signature)].sort(),
      [...door.domain].sort(),
      `${door.name} comments its outcomes`,
    );
  }
});

test("the blocker, the skip helper and the settle door only use reasons a search may hold", async () => {
  const sql = await runMigration();
  const reasons: ReadonlySet<string> = new Set(
    autonomousSourcingPersonaSearchFailureReasons,
  );
  const blocked = blockerOutcomes(sql).filter((word) => word !== "waiting");
  assert.deepEqual(blocked.sort(), [
    "cycle_cap_reached",
    "monthly_cap_reached",
    "not_enabled",
    "role_inactive",
  ]);
  for (const word of blocked) assert.ok(reasons.has(word), word);
  const skip = functionBody(
    sql,
    "private.autonomous_sourcing_persona_search_skip_reason",
  );
  const skipped = Array.from(
    new Set(
      Array.from(
        skip.matchAll(/(?:return|then) '([a-z_]+)'/gu),
        (match) => match[1]!,
      ),
    ),
  ).filter(
    (word) =>
      !autonomousSourcingPersonaSearchCompanySkipReasons.includes(
        word as never,
      ),
  );
  assert.deepEqual(skipped.sort(), [
    "company_dropped",
    "company_excluded",
    "persona_retired",
    "target_removed",
  ]);
  for (const word of skipped) assert.ok(reasons.has(word), word);
  const settle = functionBody(sql, runDoors.settle.name);
  const failed = literalsAfter(
    settle,
    "(p_outcome = 'failed' and p_failure_reason not in (",
  );
  for (const word of failed) assert.ok(reasons.has(word), word);
  assert.ok(failed.includes("results_not_stored"));
  assert.ok(failed.includes("configuration_unavailable"));
});

test("the drop counts of a persisted search are the domain's keys in the check and in the door", async () => {
  const sql = await runMigration();
  const keysIn = (text: string) =>
    Array.from(text.matchAll(/'([A-Za-z]+)'/gu), (match) => match[1]!);
  const check = sql.slice(
    sql.indexOf(
      "autonomous_sourcing_persona_searches_drop_counts_check check (",
    ),
    sql.indexOf("autonomous_sourcing_persona_searches_persisted_check"),
  );
  assert.deepEqual(keysIn(check.slice(check.indexOf("array["))), [
    ...autonomousSourcingPersonaSearchDropCountKeys,
  ]);
  const persist = functionBody(sql, runDoors.persist.name);
  const accepted = persist.slice(
    persist.indexOf(
      "private.autonomous_sourcing_counts_are_valid(p_filter_counts, array[",
    ),
  );
  assert.deepEqual(
    keysIn(accepted.slice(accepted.indexOf("array["), accepted.indexOf("]"))),
    [...autonomousSourcingPersonaSearchFilterCountKeys],
  );
  const written = persist.slice(
    persist.indexOf("drop_counts_json = pg_catalog.jsonb_build_object("),
    persist.indexOf("profiles_found = persisted_delta"),
  );
  assert.deepEqual(
    Array.from(written.matchAll(/'([A-Za-z]+)', /gu), (match) => match[1]!),
    [...autonomousSourcingPersonaSearchDropCountKeys],
  );
});

test("the code check's reasons are the domain's filter keys after the unreadable rows", () => {
  assert.deepEqual(
    [...autonomousSourcingPersonaSearchFilterCountKeys],
    ["quarantined", ...autonomousSourcingPersonaSearchCodeCheckReasons],
  );
});

test("the replaced cycle spend keeps every term of the body before it and adds the persona searches", async () => {
  const definitions = await migrationsContaining(
    "create or replace function private.autonomous_sourcing_cycle_spend(",
  );
  assert.ok(definitions.length >= 2, "the helper is replaced after the writer");
  const bodyOf = (sql: string) => {
    const start = sql.indexOf(
      "create or replace function private.autonomous_sourcing_cycle_spend(",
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
  assert.ok(terms(before).size >= 8, "the earlier body has its terms");
  for (const term of terms(before)) {
    assert.ok(newest.includes(term), `the newest body keeps ${term}`);
  }
  assert.ok(newest.includes("app.autonomous_sourcing_persona_searches"));
  assert.ok(
    newest.includes("persona_search.status = 'dispatched'"),
    "a dispatched persona search is a call in flight",
  );
  assert.ok(
    newest.includes("app.autonomous_sourcing_persona_runs") &&
      newest.includes("app.autonomous_sourcing_stage_lookups"),
    "the writer's and the stage lookups' terms are kept",
  );
});
