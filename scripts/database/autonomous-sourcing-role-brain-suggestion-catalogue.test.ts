import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingRoleBrainSuggestionDefaults,
  autonomousSourcingRoleBrainSuggestionKinds,
  autonomousSourcingRoleBrainSuggestionRanges,
  autonomousSourcingRoleBrainSuggestionRejectPicks,
  autonomousSourcingRoleBrainSuggestionResolutions,
  autonomousSourcingRoleBrainSuggestionStatuses,
} from "@provena/domain";

/**
 * PRO-650. The kinds, the states, the reject quick picks that can be a subject, the two
 * resolutions and the policy threshold are written in the domain package and in the
 * CHECKs, defaults and doors of the Role Brain suggestions migration. Nothing generates
 * one from the other, so this test reads the newest migration that defines each and fails
 * when it differs from the domain value. A new kind, state, pick or threshold extends both
 * together.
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

/** The body of one function the migration creates, up to its closing `$function$`. */
function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`create function private.${name}(`);
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

test("the suggestion table allows exactly the domain's two kinds", async () => {
  const sql = await newestMigrationContaining(
    "autonomous_sourcing_role_brain_suggestions_kind_check",
  );
  assert.deepEqual(literalsAfter(sql, "kind in ("), [
    ...autonomousSourcingRoleBrainSuggestionKinds,
  ]);
});

test("the suggestion table allows exactly the domain's four states", async () => {
  const sql = await newestMigrationContaining(
    "autonomous_sourcing_role_brain_suggestions_status_check",
  );
  const check = sql.slice(
    sql.indexOf(
      "autonomous_sourcing_role_brain_suggestions_status_check check (",
    ),
  );
  assert.deepEqual(literalsAfter(check, "status in ("), [
    ...autonomousSourcingRoleBrainSuggestionStatuses,
  ]);
});

test("a Member can close a suggestion as exactly the domain's two resolutions", async () => {
  const sql = await newestMigrationContaining(
    "create function private.resolve_autonomous_sourcing_role_brain_suggestion(",
  );
  const body = functionBody(
    sql,
    "resolve_autonomous_sourcing_role_brain_suggestion",
  );
  assert.deepEqual(literalsAfter(body, "p_resolution not in ("), [
    ...autonomousSourcingRoleBrainSuggestionResolutions,
  ]);
  const resolver = sql.slice(
    sql.indexOf(
      "autonomous_sourcing_role_brain_suggestions_resolver_check check (",
    ),
  );
  assert.deepEqual(literalsAfter(resolver, "status in ("), [
    ...autonomousSourcingRoleBrainSuggestionResolutions,
  ]);
});

test("the five reject picks are the same in the subject check, the rule's helper and the domain", async () => {
  const sql = await newestMigrationContaining(
    "autonomous_sourcing_role_brain_suggestions_subject_check",
  );
  assert.deepEqual(
    literalsAfter(sql, "when 'rejected_meeting_all' then subject_key in ("),
    [...autonomousSourcingRoleBrainSuggestionRejectPicks],
  );
  const helper = functionBody(
    sql,
    "autonomous_sourcing_role_brain_disagreements",
  );
  const tag = "$autonomous_suggestion_picks$";
  const first = helper.indexOf(tag);
  const second = helper.indexOf(tag, first + tag.length);
  assert.notEqual(first, -1);
  assert.notEqual(second, -1);
  assert.deepEqual(helper.slice(first + tag.length, second).split(","), [
    ...autonomousSourcingRoleBrainSuggestionRejectPicks,
  ]);
});

test("the policy threshold defaults to the domain's value, inside the domain's range", async () => {
  const sql = await newestMigrationContaining(
    "add column role_brain_suggestion_min_disagreements smallint",
  );
  const [low, high] =
    autonomousSourcingRoleBrainSuggestionRanges.minDisagreements;
  const fallback =
    autonomousSourcingRoleBrainSuggestionDefaults.minDisagreements;
  assert.ok(
    sql.includes(
      `add column role_brain_suggestion_min_disagreements smallint not null default ${fallback}`,
    ),
  );
  assert.ok(
    sql.includes(
      `role_brain_suggestion_min_disagreements between ${low} and ${high}`,
    ),
  );
  assert.ok(
    sql.includes(
      `where policy_row.version_number = 1) is distinct from ${fallback} then`,
    ),
    "the migration checks that version 1 reads the default",
  );
  assert.ok(
    sql.includes(`threshold between ${low} and ${high}`),
    "and a suggestion's recorded threshold keeps the same range",
  );
});

test("the rule counts a reading's value and never its evidence, and the sweep never writes a Role Brain", async () => {
  const sql = await newestMigrationContaining(
    "create function private.autonomous_sourcing_role_brain_disagreements(",
  );
  const helper = functionBody(
    sql,
    "autonomous_sourcing_role_brain_disagreements",
  );
  assert.ok(helper.includes("reading.entry ->> 'reading' = 'not_met'"));
  assert.ok(helper.includes("reading.entry ->> 'reading' <> 'met'"));
  assert.equal(helper.includes("'evidence'"), false);
  assert.ok(
    helper.includes("candidate.candidate_verdict in ('strong', 'maybe')"),
  );
  const sweep = functionBody(
    sql,
    "raise_autonomous_sourcing_role_brain_suggestions",
  );
  assert.equal(
    /(insert into|update|delete from)\s+app\.role_brain/u.test(sweep),
    false,
  );
  assert.equal(/ai_prompt_versions|ai_runs/u.test(sweep), false);
});

test("the sweep takes the Company, the Role and the Role Brain in the cron's order, and waits for no lock", async () => {
  const sql = await newestMigrationContaining(
    "create function private.raise_autonomous_sourcing_role_brain_suggestions(",
  );
  const sweep = functionBody(
    sql,
    "raise_autonomous_sourcing_role_brain_suggestions",
  );
  const company = sweep.indexOf("for share skip locked");
  const role = sweep.indexOf("for no key update skip locked");
  const brain = sweep.indexOf("for share skip locked", company + 1);
  assert.ok(company !== -1 && role > company && brain > role);
  const locks = Array.from(
    sweep.matchAll(/for (?:share|update|no key update)(?! skip locked)/gu),
  );
  assert.deepEqual(
    locks.map((match) => match[0]),
    [],
    "every row lock in the sweep skips a locked row",
  );
});
