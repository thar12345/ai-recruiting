import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  marketNewsEvidenceKeys,
  marketOpennessBatchMaximum,
  marketOpennessPersonEmployments,
  marketOpennessStates,
} from "@provena/domain";

/**
 * PRO-757. The doors that read openness for a role return states, person answers and evidence keys as
 * literals in SQL, and the domain reads them by the same names. Nothing generates one from the other, so
 * this test reads the migration and fails when a literal in one is not in the other. A state, an employment
 * or a news evidence key that a later ticket adds fails here until both sides have it.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function migration(): Promise<string> {
  const names = (await readdir(migrationsUrl)).filter((entry) =>
    entry.endsWith("_talent_intelligence_role_openness.sql"),
  );
  assert.equal(
    names.length,
    1,
    "one migration creates the role openness doors",
  );
  return readFile(new URL(names[0]!, migrationsUrl), "utf8");
}

/** The body of one function the migration creates, up to its closing `$function$`. */
function functionBody(sql: string, name: string): string {
  const start = sql.search(
    new RegExp(`create function private\\.${name}\\(`, "u"),
  );
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

function distinctSorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort();
}

test("the batch maximum of the id check is the domain's", async () => {
  const body = functionBody(
    await migration(),
    "market_openness_id_list_is_valid",
  );
  const limits = /cardinality\(p_ids\) between 1 and (\d+)/u.exec(body);
  assert.ok(limits, "the id check bounds the length");
  assert.equal(Number(limits[1]), marketOpennessBatchMaximum);
});

test("the states the company helper returns are the domain's", async () => {
  const body = functionBody(await migration(), "market_openness_company_json");
  const states = Array.from(
    body.matchAll(/'state', '([a-z]+)'/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(distinctSorted(states), [...marketOpennessStates].sort());
  assert.ok(
    body.includes(
      "private.market_signal_score_state(company_row.openness_scored_on, p_as_of)",
    ),
    "a company's state is the tracker's own rule",
  );
  assert.ok(
    body.includes("company_row.tracking_status = 'dormant'"),
    "a dormant company is answered before its score is read",
  );
});

test("the employments the person door returns are the domain's", async () => {
  const body = functionBody(
    await migration(),
    "load_market_openness_for_person",
  );
  const employments = Array.from(
    body.matchAll(/'employment', '([a-z_]+)'/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(
    distinctSorted(employments),
    [...marketOpennessPersonEmployments].sort(),
  );
});

test("a news signal gives only keys of its closed evidence", async () => {
  const body = functionBody(await migration(), "market_openness_company_json");
  const keys = distinctSorted(
    Array.from(
      body.matchAll(/evidence_json ->> '([A-Za-z]+)'/gu),
      (match) => match[1]!,
    ),
  );
  assert.deepEqual(keys, ["detail", "publisher"]);
  for (const key of keys) {
    assert.ok(
      (marketNewsEvidenceKeys as readonly string[]).includes(key),
      `${key} is a closed news evidence key`,
    );
  }
  for (const secret of ["taskId", "scope", "schemaVersion", "leaderRole"]) {
    assert.ok(
      !body.includes(`'${secret}'`),
      `${secret} never leaves with a news signal`,
    );
  }
});

test("no door evaluates a weight, a fade or a rule", async () => {
  const sql = await migration();
  for (const name of [
    "market_openness_company_json",
    "market_openness_rules_json",
    "load_market_openness_for_function",
    "load_market_openness_for_function_for_member",
    "load_market_openness_for_person",
  ]) {
    const body = functionBody(sql, name).toLowerCase();
    for (const word of ["fade", "weight", "market_signal_rules_json"]) {
      assert.ok(!body.includes(word), `${name} does not name ${word}`);
    }
  }
});
