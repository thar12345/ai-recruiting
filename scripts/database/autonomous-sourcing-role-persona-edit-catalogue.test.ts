import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingRolePersonaAddOutcomes,
  autonomousSourcingRolePersonaChangeOutcomes,
  autonomousSourcingRolePersonaEditContextOutcomes,
  autonomousSourcingRolePersonaEditOutcomes,
  autonomousSourcingRolePersonaLimits,
  autonomousSourcingRolePersonaMemberActions,
  autonomousSourcingRolePersonaRetireNoteLength,
  autonomousSourcingRolePersonaRetireReasons,
} from "@provena/domain";

/**
 * PRO-785. The Member persona edits' action list, outcomes and lengths are written in the domain
 * package and again in the CHECKs and doors of its migration. Nothing generates one from the other,
 * so this test reads the migration that creates the action table and fails when a literal differs
 * from the domain value. A new action or outcome extends both together.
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
    "create table app.autonomous_sourcing_role_persona_actions",
  );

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

/**
 * The outcomes a body answers with: every `return query select '<outcome>'::text` and every
 * `done_outcome := '<outcome>'`, once each.
 */
function returnedOutcomes(body: string): readonly string[] {
  return Array.from(
    new Set([
      ...Array.from(
        body.matchAll(/return query select '([a-z_]+)'::text/gu),
        (match) => match[1]!,
      ),
      ...Array.from(
        body.matchAll(/done_outcome := '([a-z_]+)'/gu),
        (match) => match[1]!,
      ),
    ]),
  );
}

/** The outcomes a door's comment lists after "Outcomes:". */
function commentedOutcomes(sql: string, signature: string): readonly string[] {
  const start = sql.indexOf(`comment on function ${signature} is`);
  assert.notEqual(start, -1, `${signature} has a comment`);
  const text = sql.slice(start, sql.indexOf("';", start));
  const list = /Outcomes: ([^.]+)\./u.exec(text)?.[1];
  assert.ok(list, `${signature} lists its outcomes`);
  return list.split(",").map((word) => word.trim());
}

const sorted = (values: readonly string[]): string[] => [...values].sort();

const doors = {
  add: {
    name: "private.add_autonomous_sourcing_role_persona",
    signature:
      "private.add_autonomous_sourcing_role_persona(uuid, uuid, uuid, text, text, jsonb, uuid, uuid)",
  },
  change: {
    name: "private.change_autonomous_sourcing_role_persona",
    signature:
      "private.change_autonomous_sourcing_role_persona(text, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid)",
  },
  edit: {
    name: "private.edit_autonomous_sourcing_role_persona",
    signature:
      "private.edit_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, text, text, jsonb, uuid, uuid)",
  },
  load: {
    name: "private.load_autonomous_sourcing_role_persona_edit_context",
    signature:
      "private.load_autonomous_sourcing_role_persona_edit_context(uuid, uuid, uuid)",
  },
  release: {
    name: "private.release_autonomous_sourcing_role_persona",
    signature:
      "private.release_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, uuid, uuid)",
  },
  restore: {
    name: "private.restore_autonomous_sourcing_role_persona",
    signature:
      "private.restore_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, uuid, uuid)",
  },
  retire: {
    name: "private.retire_autonomous_sourcing_role_persona",
    signature:
      "private.retire_autonomous_sourcing_role_persona(uuid, uuid, uuid, uuid, bigint, text, uuid, uuid)",
  },
} as const;

test("the action table's check has exactly the domain's member actions, in order", async () => {
  const sql = await migration();
  const table = tableBody(sql, "autonomous_sourcing_role_persona_actions");
  assert.deepEqual(literalsAfter(table, "action in ("), [
    ...autonomousSourcingRolePersonaMemberActions,
  ]);
});

test("the action table's version check names the actions that write a version", async () => {
  const sql = await migration();
  const table = tableBody(sql, "autonomous_sourcing_role_persona_actions");
  assert.deepEqual(literalsAfter(table, "(action in ("), ["edited", "added"]);
  assert.match(table, /\(action = 'retired'\) = \(note is not null\)/u);
});

test("the note length of the table, the helper and the domain are the same number", async () => {
  const sql = await migration();
  const length = autonomousSourcingRolePersonaRetireNoteLength;
  assert.match(
    tableBody(sql, "autonomous_sourcing_role_persona_actions"),
    new RegExp(`line_is_valid\\(note, ${String(length)}\\)`, "u"),
  );
  assert.match(
    functionBody(sql, doors.change.name),
    new RegExp(`line_is_valid\\(p_note, ${String(length)}\\)`, "u"),
  );
});

test("the edit and add doors check the label and rationale lengths of the domain", async () => {
  const sql = await migration();
  for (const door of [doors.edit, doors.add]) {
    const body = functionBody(sql, door.name);
    assert.match(
      body,
      new RegExp(
        `line_is_valid\\(p_label, ${String(autonomousSourcingRolePersonaLimits.labelLength)}\\)`,
        "u",
      ),
    );
    assert.match(
      body,
      new RegExp(
        `line_is_valid\\(p_rationale, ${String(autonomousSourcingRolePersonaLimits.rationaleLength)}\\)`,
        "u",
      ),
    );
  }
});

test("the edit door answers exactly the domain's edit outcomes", async () => {
  const sql = await migration();
  assert.deepEqual(
    sorted(returnedOutcomes(functionBody(sql, doors.edit.name))),
    sorted(autonomousSourcingRolePersonaEditOutcomes),
  );
  assert.deepEqual(
    sorted(commentedOutcomes(sql, doors.edit.signature)),
    sorted(autonomousSourcingRolePersonaEditOutcomes),
  );
});

test("the add door answers exactly the domain's add outcomes", async () => {
  const sql = await migration();
  assert.deepEqual(
    sorted(returnedOutcomes(functionBody(sql, doors.add.name))),
    sorted(autonomousSourcingRolePersonaAddOutcomes),
  );
  assert.deepEqual(
    sorted(commentedOutcomes(sql, doors.add.signature)),
    sorted(autonomousSourcingRolePersonaAddOutcomes),
  );
});

test("the change helper answers exactly the domain's change outcomes", async () => {
  const sql = await migration();
  assert.deepEqual(
    sorted(returnedOutcomes(functionBody(sql, doors.change.name))),
    sorted(autonomousSourcingRolePersonaChangeOutcomes),
  );
});

test("the three change doors together list exactly the domain's change outcomes", async () => {
  const sql = await migration();
  const listed = new Set([
    ...commentedOutcomes(sql, doors.retire.signature),
    ...commentedOutcomes(sql, doors.restore.signature),
    ...commentedOutcomes(sql, doors.release.signature),
  ]);
  assert.deepEqual(
    sorted([...listed]),
    sorted(autonomousSourcingRolePersonaChangeOutcomes),
  );
  for (const outcome of ["retired", "restored", "released"] as const) {
    const owners = [doors.retire, doors.restore, doors.release].filter((door) =>
      commentedOutcomes(sql, door.signature).includes(outcome),
    );
    assert.equal(owners.length, 1, `${outcome} belongs to one door`);
  }
});

test("the read door answers exactly the domain's context outcomes", async () => {
  const sql = await migration();
  assert.deepEqual(
    sorted(returnedOutcomes(functionBody(sql, doors.load.name))),
    sorted(autonomousSourcingRolePersonaEditContextOutcomes),
  );
  assert.deepEqual(
    sorted(commentedOutcomes(sql, doors.load.signature)),
    sorted(autonomousSourcingRolePersonaEditContextOutcomes),
  );
});

test("a retirement is written with the store's member_retired reason", async () => {
  const sql = await migration();
  assert.ok(
    autonomousSourcingRolePersonaRetireReasons.includes("member_retired"),
  );
  assert.match(
    functionBody(sql, doors.change.name),
    /retired_reason = 'member_retired'/u,
  );
});
