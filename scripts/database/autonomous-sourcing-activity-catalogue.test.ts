import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingMonthlyCapBoundsUsd,
  autonomousSourcingMonthlyCapOutcomes,
  autonomousSourcingOutsideCycleSpendKinds,
  autonomousSourcingSpendSources,
  usdToMicroUsd,
} from "@provena/domain";

/**
 * PRO-651. The cap bounds, the sources of a month's spend, the kinds of spend outside
 * cycles and the answers of the cap door are written in the domain package and as
 * literals in the activity migration. Nothing generates one from the other, so this
 * test reads the migration and fails when a literal differs from the domain value.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function activityMigration(): Promise<string> {
  const name = (await readdir(migrationsUrl))
    .filter((entry) => entry.endsWith("_autonomous_sourcing_activity.sql"))
    .sort()
    .at(-1);
  assert.ok(name, "the activity migration exists");
  return readFile(new URL(name, migrationsUrl), "utf8");
}

/** The body of one function the migration creates, up to its closing `$function$`. */
function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`create function private.${name}(`);
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

const sorted = (values: Iterable<string>) => [...values].sort();

test("the cap door accepts exactly the domain's whole dollar bounds, in millionths", async () => {
  const body = functionBody(
    await activityMigration(),
    "set_autonomous_sourcing_monthly_cap",
  );
  const minimum = usdToMicroUsd(autonomousSourcingMonthlyCapBoundsUsd.min);
  const maximum = usdToMicroUsd(autonomousSourcingMonthlyCapBoundsUsd.max);
  assert.ok(
    body.includes(`not between ${minimum} and ${maximum}`),
    "the door refuses a cap outside the domain's bounds",
  );
  assert.ok(
    body.includes("p_monthly_cap_micro_usd % 1000000 <> 0"),
    "the door refuses a part of a dollar",
  );
  assert.equal(minimum, 1_000_000);
  assert.equal(maximum, 10_000_000_000);
});

test("the month's spend parts are exactly the domain's four sources", async () => {
  const body = functionBody(
    await activityMigration(),
    "autonomous_sourcing_month_spend_parts",
  );
  const sources = Array.from(
    body.matchAll(/select '([a-z_]+)'::text,/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(sources, [...autonomousSourcingSpendSources]);
});

test("the read's source keys name the same four sources in camel case", async () => {
  const body = functionBody(
    await activityMigration(),
    "load_autonomous_sourcing_activity",
  );
  assert.ok(body.includes("when 'cycles' then 'cycles'"));
  assert.ok(body.includes("when 'target_list_builds' then 'targetListBuilds'"));
  assert.ok(body.includes("when 'company_checks' then 'companyChecks'"));
  assert.ok(body.includes("else 'learningRuns' end"));
  assert.equal(autonomousSourcingSpendSources.length, 4);
});

test("spend outside cycles names exactly the domain's three kinds", async () => {
  const body = functionBody(
    await activityMigration(),
    "load_autonomous_sourcing_activity",
  );
  const rows = body.slice(
    body.indexOf("with other_rows as ("),
    body.indexOf("ranked as ("),
  );
  const kinds = Array.from(
    rows.matchAll(/select '([a-z_]+)'::text(?: as kind)?, /gu),
    (match) => match[1]!,
  );
  assert.deepEqual(
    sorted(kinds),
    sorted(autonomousSourcingOutsideCycleSpendKinds),
  );
});

test("the cap door answers exactly the domain's eleven outcomes", async () => {
  const sql = await activityMigration();
  const body = functionBody(sql, "set_autonomous_sourcing_monthly_cap");
  const returned = new Set<string>();
  for (const match of body.matchAll(
    /return query select '([a-z_]+)'::text/gu,
  )) {
    returned.add(match[1]!);
  }
  // The outcomes the door returns by name, then the two it computes: saved becomes
  // paused or unpaused, and replayed is answered from the stored record.
  returned.add("saved");
  returned.add("paused");
  returned.add("unpaused");
  assert.ok(body.includes("result_outcome text := 'saved'"));
  assert.ok(body.includes("result_outcome := 'paused'"));
  assert.ok(body.includes("result_outcome := 'unpaused'"));
  assert.deepEqual(
    sorted(returned),
    sorted(autonomousSourcingMonthlyCapOutcomes),
  );
  const comment = sql.slice(
    sql.indexOf(
      "comment on function private.set_autonomous_sourcing_monthly_cap",
    ),
  );
  const closed = comment.slice(
    comment.indexOf("Closed outcomes: ") + 17,
    comment.indexOf(".';"),
  );
  assert.deepEqual(closed.split(", "), [
    ...autonomousSourcingMonthlyCapOutcomes,
  ]);
});

test("the cap door writes the sweep's pause and clearing audit actions and its own", async () => {
  const body = functionBody(
    await activityMigration(),
    "set_autonomous_sourcing_monthly_cap",
  );
  for (const action of [
    "autonomous_sourcing.monthly_cap_changed",
    "autonomous_sourcing.paused",
    "autonomous_sourcing.unpaused",
  ]) {
    assert.ok(body.includes(`'${action}'`), `${action} is written`);
  }
  assert.ok(
    body.includes("private.autonomous_sourcing_advance_state(p_role_id)"),
    "the pause decision is the sweep's own",
  );
  assert.ok(
    !body.includes("pause_override"),
    "the Resume mark is never written",
  );
  assert.ok(
    !body.includes("outbox_events"),
    "the door opens no cycle and writes no event",
  );
});
