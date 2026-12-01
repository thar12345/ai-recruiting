import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { talentFunctionKeys } from "@provena/domain";

/**
 * PRO-751. The functions a Role may have are written in the domain package and in one database helper
 * that the correction table's check reads. Nothing generates one from the other, so this test reads the
 * migrations and fails when a key is in one and not the other, or in a different order. A key a later
 * ticket adds fails here until both lists have it.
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

/** The body of one function the migration creates, up to its closing `$function$`. */
function functionBody(sql: string, name: string): string {
  const start = sql.search(
    new RegExp(`create (?:or replace )?function private\\.${name}\\(`, "u"),
  );
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

/** The newest migration's body of a function, which is the one in force. */
async function latestFunctionBody(name: string): Promise<string> {
  const pattern = new RegExp(
    `create (?:or replace )?function private\\.${name}\\(`,
    "u",
  );
  const defining = (await migrations()).filter(({ sql }) => pattern.test(sql));
  assert.ok(defining.length > 0, `${name} is created`);
  return functionBody(defining.at(-1)!.sql, name);
}

test("the functions in force are the domain's, in the same order", async () => {
  const body = await latestFunctionBody("talent_role_function_is_known");
  const list = /p_function_key in \(([^)]*)\)/u.exec(body)?.[1];
  assert.ok(list, "the helper lists its functions");
  const keys = Array.from(list.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!);
  assert.deepEqual(keys, [...talentFunctionKeys]);
});

test("the correction table checks its key with the helper", async () => {
  const defining = (await migrations()).filter(({ sql }) =>
    sql.includes("create table app.talent_role_function_assignments ("),
  );
  assert.equal(defining.length, 1);
  assert.ok(
    defining[0]!.sql.includes(
      "check (\n    function_key is null or private.talent_role_function_is_known(function_key))",
    ),
    "the table's function check reads the helper",
  );
});

test("the correction door refuses a key the helper does not know", async () => {
  const body = await latestFunctionBody("set_talent_role_function");
  assert.ok(
    body.includes("not private.talent_role_function_is_known(p_function_key)"),
    "the door asks the helper before it writes",
  );
});
