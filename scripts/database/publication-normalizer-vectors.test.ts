import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("PostgreSQL and TypeScript execute exactly the same suppression vectors", async () => {
  const [sql, source] = await Promise.all([
    readFile(
      new URL(
        "../../supabase/tests/38_publish_campaign_members.test.sql",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../../packages/domain/src/company-suppression.vectors.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ]);
  const vectorBlock = /\$vectors\$\n([\s\S]*?)\n\$vectors\$/u.exec(sql)?.[1];
  assert.ok(
    vectorBlock,
    "the SQL executor must carry the canonical shared vectors",
  );
  assert.deepEqual(JSON.parse(vectorBlock), JSON.parse(source));
});

test("SQL Unicode ranges and compatibility maps match pinned JavaScript semantics", async () => {
  const sql = await readFile(
    new URL(
      "../../supabase/migrations/20260907023923_publish_campaign_members.sql",
      import.meta.url,
    ),
    "utf8",
  );
  for (const [name, pattern] of [
    ["letter_number", /[\p{L}\p{N}]/u],
    ["cased", /\p{Cased}/u],
    ["case_ignorable", /\p{Case_Ignorable}/u],
  ] as const) {
    const marker = `$${name}_ranges$`;
    const block = sql.split(marker)[1];
    assert.ok(
      block,
      `the SQL predicate must retain ${name}'s checked range literal`,
    );
    const actual = [...block.matchAll(/\[(\d+),(\d+)\)/gu)].map((match) => [
      Number(match[1]),
      Number(match[2]),
    ]);
    const expected: [number, number][] = [];
    for (let point = 0; point <= 0x10ffff; point += 1) {
      if (!pattern.test(String.fromCodePoint(point))) continue;
      const prior = expected.at(-1);
      if (prior?.[1] === point) prior[1] = point + 1;
      else expected.push([point, point + 1]);
    }
    assert.deepEqual(
      actual,
      expected,
      "runtime Unicode changes need an explicit reviewed SQL contract update",
    );
  }
  for (const [name, expectedSize] of [
    ["nfkc", 37],
    ["lower", 55],
  ] as const) {
    const from = sql.split(`$${name}_from$`)[1];
    const to = sql.split(`$${name}_to$`)[1];
    assert.ok(from);
    assert.ok(to);
    assert.equal([...from].length, expectedSize);
    assert.equal([...to].length, expectedSize);
    assert.equal(
      name === "nfkc" ? from.normalize("NFKC") : from.toLowerCase(),
      to,
    );
  }
});
