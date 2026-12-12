import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingPauseReasons,
  autonomousSourcingPersonaModeMoveOutcomes,
  autonomousSourcingPersonaModes,
  autonomousSourcingCycleTriggers,
} from "@provena/domain";

/**
 * PRO-780. The persona modes and the outcomes of the move to `role_personas` are written in the domain
 * package and as literals in the checks and the door of the persona mode migration. Nothing generates one
 * from the other, so this test reads the newest migration that defines each and fails when it differs from
 * the domain list. It also holds that nothing writes the two new pause reasons or the new cycle trigger yet.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function migrations(): Promise<
  readonly { readonly name: string; readonly sql: string }[]
> {
  const names = (await readdir(migrationsUrl))
    .filter((entry) => entry.endsWith(".sql"))
    .sort();
  return Promise.all(
    names.map(async (name) => ({
      name,
      sql: await readFile(new URL(name, migrationsUrl), "utf8"),
    })),
  );
}

async function personaModeMigration(): Promise<string> {
  const found = (await migrations()).filter(({ name }) =>
    name.endsWith("_autonomous_sourcing_persona_mode.sql"),
  );
  assert.equal(found.length, 1);
  return found[0]!.sql;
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

function bodyOf(sql: string, name: string): string {
  const start = sql.indexOf(`create function private.${name}(`);
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

test("the settings and cycles checks allow exactly the domain's two modes", async () => {
  const sql = await personaModeMigration();
  for (const constraint of [
    "constraint autonomous_sourcing_settings_persona_mode_check check (",
    "constraint autonomous_sourcing_cycles_persona_mode_check check (",
  ]) {
    assert.deepEqual(
      literalsAfter(sql, `${constraint}\n    persona_mode in (`),
      [...autonomousSourcingPersonaModes],
    );
  }
  assert.equal(
    sql.split("persona_mode text not null default 'per_company'").length - 1,
    2,
    "both columns default to the mode every existing row runs in",
  );
  assert.equal(autonomousSourcingPersonaModes[0], "per_company");
});

test("the move door answers exactly the domain's outcomes", async () => {
  const body = bodyOf(
    await personaModeMigration(),
    "move_autonomous_sourcing_to_role_personas",
  );
  const outcomes = Array.from(
    body.matchAll(/return query select '([a-z_]+)'::text/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(
    [...new Set(outcomes)].sort(),
    [...autonomousSourcingPersonaModeMoveOutcomes].sort(),
  );
});

test("the read door answers loaded, actor_forbidden and invalid_request", async () => {
  const body = bodyOf(
    await personaModeMigration(),
    "load_autonomous_sourcing_persona_modes",
  );
  const outcomes = Array.from(
    body.matchAll(/return query select '([a-z_]+)'::text/gu),
    (match) => match[1]!,
  );
  assert.deepEqual([...new Set(outcomes)].sort(), [
    "actor_forbidden",
    "invalid_request",
    "loaded",
  ]);
});

test("the settings pause check and the cycle trigger check carry the new values, in the domain's lists", async () => {
  const sql = await personaModeMigration();
  assert.deepEqual(
    literalsAfter(sql, "pause_reason is null or pause_reason in (")
      .slice()
      .sort(),
    [...autonomousSourcingPauseReasons].sort(),
  );
  assert.deepEqual(literalsAfter(sql, "trigger in ("), [
    ...autonomousSourcingCycleTriggers,
  ]);
  assert.deepEqual(autonomousSourcingPauseReasons.slice(2, 3), [
    "member_paused",
  ]);
  assert.ok(autonomousSourcingCycleTriggers.includes("auto_start"));
});

test("no function writes the new pause reasons or the new cycle trigger", async () => {
  const personaOnly = ["member_paused", "weekly_target_met", "auto_start"];
  // The next round migration computes both holds and returns their names; it never stores one, which
  // autonomous-sourcing-next-round-catalogue.test.ts holds. The cycle trigger stays unwritten here.
  const computedHolds = ["member_paused", "weekly_target_met"];
  const writers: string[] = [];
  for (const { name, sql } of await migrations()) {
    // Strip the check lists, the comments and the self-checks that only name the values.
    const code = sql
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n");
    for (const value of personaOnly) {
      if (
        name.endsWith("_autonomous_sourcing_next_round.sql") &&
        computedHolds.includes(value)
      ) {
        continue;
      }
      for (const match of code.matchAll(
        new RegExp(`(?:=|:=|then|else|values \\()\\s*'${value}'`, "gu"),
      )) {
        writers.push(`${name}: ${match[0]}`);
      }
    }
  }
  assert.deepEqual(writers, []);
});
