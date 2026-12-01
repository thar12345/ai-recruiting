import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingBriefCompanyBrainSections,
  autonomousSourcingBriefLimits,
  autonomousSourcingBriefRoleBrainSections,
  autonomousSourcingBriefSchemaVersion,
  autonomousSourcingBriefSourceKinds,
} from "@provena/domain";

/**
 * PRO-781. The brief's shape is written twice: as the domain's validator and as the SQL helper the table
 * check runs. Nothing generates one from the other, so this test reads the migration and fails when the
 * helper's limits, key lists, id prefixes and list paths, the source kinds the table accepts, the sections
 * the inputs door reads and the doors' outcomes differ from the domain's constants and from a brief the
 * domain builds from the shared vectors.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);
const vectorsUrl = new URL(
  "../../packages/domain/src/autonomous-sourcing/brief.vectors.json",
  import.meta.url,
);

async function briefMigration(): Promise<string> {
  const names = (await readdir(migrationsUrl)).filter((entry) =>
    entry.endsWith("_autonomous_sourcing_brief_snapshot.sql"),
  );
  assert.equal(names.length, 1);
  return readFile(new URL(names[0]!, migrationsUrl), "utf8");
}

function bodyOf(sql: string, signature: string): string {
  const start = sql.indexOf(`create function private.${signature}`);
  assert.notEqual(start, -1, `${signature} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${signature} ends`);
  return sql.slice(start, end);
}

/** The quoted words between `anchor` and the next closing parenthesis. */
function literalsAfter(sql: string, anchor: string): readonly string[] {
  const start = sql.indexOf(anchor);
  assert.notEqual(start, -1, `${anchor} is present`);
  const from = start + anchor.length;
  const close = sql.indexOf(")", from);
  return Array.from(
    sql.slice(from, close).matchAll(/'([A-Za-z_]+)'/gu),
    (match) => match[1]!,
  );
}

type Vectors = {
  builds: ReadonlyArray<{ expected: { brief?: unknown; outcome: string } }>;
};

type Entry = Readonly<Record<string, unknown>>;
type BriefShape = Readonly<{
  antiPatterns: readonly Entry[];
  company: Entry &
    Readonly<{
      growth: readonly Entry[];
      sellsTo: readonly Entry[];
      stage: Entry;
      stageAndFunding: readonly Entry[];
      whatTheyDo: readonly Entry[];
    }>;
  locationRule: readonly Entry[];
  mustHaves: readonly Entry[];
  namedCompanies: readonly Entry[];
  niceToHaves: readonly Entry[];
  role: Entry;
  seniority: Entry & Readonly<{ texts: readonly Entry[] }>;
  targetBackgrounds: readonly Entry[];
}>;

async function readyBrief(): Promise<BriefShape> {
  const vectors = JSON.parse(await readFile(vectorsUrl, "utf8")) as Vectors;
  const ready = vectors.builds[0];
  assert.equal(ready?.expected.outcome, "ready");
  return ready.expected.brief as BriefShape;
}

function keysOf(value: unknown): readonly string[] {
  return Object.keys(value as Record<string, unknown>).sort();
}

function listedKeys(sql: string, anchor: string): readonly string[] {
  return [...literalsAfter(sql, anchor)].sort();
}

test("the helper holds the domain's limits", async () => {
  const body = bodyOf(
    await briefMigration(),
    "autonomous_sourcing_brief_json_is_valid(",
  );
  assert.ok(
    body.includes(
      `pg_catalog.jsonb_array_length(list_value) > ${autonomousSourcingBriefLimits.itemsPerSection}`,
    ),
    "the item count per list",
  );
  assert.ok(
    body.includes(
      `pg_catalog.char_length(entry_row.entry_value ->> 'text') not between 1 and ${autonomousSourcingBriefLimits.itemLength}`,
    ),
    "the item length",
  );
  assert.ok(
    body.includes(
      `pg_catalog.char_length(entry_row.entry_value ->> 'sourceKey') not between 1 and ${autonomousSourcingBriefLimits.sourceKeyLength}`,
    ),
    "the source key length",
  );
  assert.ok(
    body.includes(
      `pg_catalog.char_length(p_brief #>> '{role,title}') not between 1 and ${autonomousSourcingBriefLimits.roleTitleLength}`,
    ),
    "the role title length",
  );
  assert.ok(
    body.includes(
      `(p_brief -> 'schemaVersion') <> '${autonomousSourcingBriefSchemaVersion}'::jsonb`,
    ),
    "the schema version",
  );
});

test("the helper holds the keys, the list paths and the id prefixes of a brief the domain builds", async () => {
  const sql = await briefMigration();
  const body = bodyOf(sql, "autonomous_sourcing_brief_json_is_valid(");
  const brief = await readyBrief();

  assert.deepEqual(
    listedKeys(body, "foreach key_name in array array["),
    keysOf(brief),
    "the top-level keys",
  );
  assert.ok(
    body.includes(
      `private.autonomous_sourcing_brief_key_count(p_brief) <> ${keysOf(brief).length}`,
    ),
  );
  for (const [path, value] of [
    ["role", brief.role],
    ["seniority", brief.seniority],
    ["company", brief.company],
  ] as const) {
    assert.ok(
      body.includes(
        `private.autonomous_sourcing_brief_key_count(p_brief -> '${path}') <> ${keysOf(value).length}`,
      ),
      `the key count of ${path}`,
    );
    for (const key of keysOf(value)) {
      assert.ok(
        body.includes(`(p_brief -> '${path}') ? '${key}'`),
        `${path}.${key} is required`,
      );
    }
  }
  const { stage } = brief.company;
  assert.ok(
    body.includes(
      `private.autonomous_sourcing_brief_key_count(stage_value) <> ${keysOf(stage).length}`,
    ),
  );
  for (const key of keysOf(stage)) {
    assert.ok(body.includes(`stage_value ? '${key}'`), `stage.${key}`);
  }

  const lists = [
    ["identified", "m", "mustHaves", brief.mustHaves],
    ["identified", "n", "niceToHaves", brief.niceToHaves],
    ["identified", "a", "antiPatterns", brief.antiPatterns],
    ["keyed", null, "targetBackgrounds", brief.targetBackgrounds],
    ["keyed", null, "locationRule", brief.locationRule],
    ["keyed", null, "namedCompanies", brief.namedCompanies],
    ["keyed", null, "seniority', 'texts", brief.seniority.texts],
    ["plain", null, "company', 'whatTheyDo", brief.company.whatTheyDo],
    ["plain", null, "company', 'sellsTo", brief.company.sellsTo],
    [
      "plain",
      null,
      "company', 'stageAndFunding",
      brief.company.stageAndFunding,
    ],
    ["plain", null, "company', 'growth", brief.company.growth],
  ] as const;
  for (const [kind, prefix, path] of lists) {
    const prefixLiteral = prefix === null ? "null" : `'${prefix}'`;
    assert.ok(
      body.includes(`(array['${path}']::text[], '${kind}', ${prefixLiteral})`),
      `the list ${path} is ${kind} with prefix ${prefixLiteral}`,
    );
  }
  // The entry kinds carry the key counts the domain's entries have.
  const entryKeys = {
    identified: keysOf(brief.mustHaves[0]).length,
    keyed: keysOf(brief.targetBackgrounds[0]).length,
    plain: keysOf(brief.company.whatTheyDo[0]).length,
  };
  assert.ok(
    body.includes(
      `case list_row.entry_kind when 'identified' then ${entryKeys.identified} when 'keyed' then ${entryKeys.keyed} else ${entryKeys.plain} end`,
    ),
  );
  // Every section of the domain that is a list is checked, and nothing else.
  assert.equal(lists.length, 11);
  assert.equal(
    autonomousSourcingBriefRoleBrainSections.length +
      autonomousSourcingBriefCompanyBrainSections.length,
    lists.length,
    "one list for each Brain section the builder reads",
  );
});

test("the table accepts exactly the domain's source kinds and the shape the helper checks", async () => {
  const sql = await briefMigration();
  assert.deepEqual(
    literalsAfter(
      sql,
      "constraint autonomous_sourcing_briefs_source_kind_check check (source_kind in (",
    ),
    [...autonomousSourcingBriefSourceKinds],
  );
  assert.ok(
    sql.includes(
      `constraint autonomous_sourcing_briefs_schema_version_check check (schema_version = ${autonomousSourcingBriefSchemaVersion})`,
    ),
  );
  assert.ok(
    sql.includes("private.autonomous_sourcing_brief_json_is_valid(brief_json)"),
  );
});

test("the inputs door reads the sections the builder maps and no others", async () => {
  const body = bodyOf(
    await briefMigration(),
    "load_autonomous_sourcing_brief_inputs(",
  );
  const sections = Array.from(
    body.matchAll(/and item_row\.section in \(([^)]*)\)/gu),
    (match) =>
      Array.from(match[1]!.matchAll(/'([a-z_]+)'/gu), (word) => word[1]!),
  );
  assert.equal(sections.length, 2);
  assert.deepEqual(
    [...sections[0]!].sort(),
    [...autonomousSourcingBriefRoleBrainSections].sort(),
  );
  assert.deepEqual(
    [...sections[1]!].sort(),
    [...autonomousSourcingBriefCompanyBrainSections].sort(),
  );
  assert.ok(body.includes("picked.item_position <= 50"));
  assert.ok(body.includes("picked.item_position <= 20"));
  assert.ok(body.includes("pg_catalog.left(item_row.display_text, 5000)"));
});

test("each door answers with its closed outcomes and the grants name the worker only", async () => {
  const sql = await briefMigration();
  const outcomesOf = (body: string) =>
    [
      ...new Set(
        Array.from(
          body.matchAll(/return query select '([a-z_]+)'::text/gu),
          (match) => match[1]!,
        ),
      ),
    ].sort();
  assert.deepEqual(
    outcomesOf(bodyOf(sql, "load_autonomous_sourcing_brief_inputs(")),
    ["invalid_request", "loaded", "role_not_found"],
  );
  assert.deepEqual(outcomesOf(bodyOf(sql, "save_autonomous_sourcing_brief(")), [
    "existing",
    "fingerprint_conflict",
    "invalid_request",
    "role_not_found",
    "saved",
    "sources_changed",
  ]);
  assert.deepEqual(outcomesOf(bodyOf(sql, "load_autonomous_sourcing_brief(")), [
    "invalid_request",
    "loaded",
    "not_found",
  ]);
  const grant = sql.slice(sql.lastIndexOf("grant execute on function"));
  assert.ok(grant.includes("to provena_worker;"));
  assert.ok(!/to provena_web/u.test(sql), "no grant to the web runtime");
});
