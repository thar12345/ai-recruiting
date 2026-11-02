import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { linkShortenerDomains, nonEmployerHosts } from "@provena/domain";

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);
const definitionPattern =
  /create (?:or replace )?function private\.is_employer_identity_domain\(p_domain text\)[\s\S]*?\$function\$([\s\S]*?)\$function\$/u;

/** The newest migration that defines the predicate, since a later one replaces an earlier body. */
async function newestDefinitionBody(): Promise<string> {
  const files = (await readdir(migrationsUrl))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  for (const name of files.reverse()) {
    const match = definitionPattern.exec(
      await readFile(new URL(name, migrationsUrl), "utf8"),
    );
    if (match) return match[1]!;
  }
  assert.fail("no migration defines private.is_employer_identity_domain");
}

function quotedLiterals(arrayText: string): string[] {
  return [...arrayText.matchAll(/'([^']*)'/gu)].map((match) => match[1]!);
}

test("private.is_employer_identity_domain lists the same hosts as isEmployerIdentityDomain", async () => {
  const body = await newestDefinitionBody();
  const arrays = [...body.matchAll(/array\[([^\]]*)\]/gu)].map((match) =>
    quotedLiterals(match[1]!),
  );
  assert.equal(
    arrays.length,
    2,
    "the body holds one exact-host array and one shortener array",
  );
  const [exactHosts, shorteners] = arrays as [string[], string[]];
  assert.deepEqual([...exactHosts].sort(), [...nonEmployerHosts].sort());
  assert.deepEqual(shorteners, [...linkShortenerDomains]);
});

test("the SQL predicate lower-cases its input and matches subdomains the way TypeScript does", async () => {
  const body = await newestDefinitionBody();
  assert.match(body, /pg_catalog\.lower\(p_domain\) = shortener\.host/u);
  assert.match(
    body,
    /pg_catalog\.lower\(p_domain\) like '%\.' \|\| shortener\.host/u,
  );
  assert.match(body, /pg_catalog\.lower\(p_domain\) <> all \(array\[/u);
});
