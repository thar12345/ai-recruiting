import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  contextBrainCompanySections,
  contextBrainCoverages,
  contextBrainEvidenceKinds,
  contextBrainEvidencePerItemMaximum,
  contextBrainInvalidVersionReasons,
  contextBrainItemOrigins,
  contextBrainItemsPerSectionMaximum,
  contextBrainItemTextMaximumCharacters,
  contextBrainQuoteMaximumCharacters,
  contextBrainRoleSections,
  contextBrainScopes,
  contextBrainVersionListMaximum,
  contextBrainVersionSources,
  contextBrainWebPublisherMaximumCharacters,
  contextBrainWebTitleMaximumCharacters,
  contextBrainWebUrlMaximumCharacters,
  contextQuoteDoubleQuoteCharacters,
  contextQuoteSingleQuoteCharacters,
  contextQuoteWhitespaceCharacters,
  isContextBrainStableKey,
  textContainsContactDetails,
} from "@provena/domain";

/**
 * PRO-732. The Brain vocabulary and limits are written in the domain package and as literals in
 * the Context Brains migration. Nothing generates one from the other, so this test reads the
 * migration and fails when a literal differs from the domain value, which keeps "one named
 * constant" true across SQL and TypeScript.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

/** The newest migration whose text contains an anchor, read whole. */
async function newestMigrationWith(
  anchor: string,
  description: string,
): Promise<string> {
  const names = (await readdir(migrationsUrl)).filter((entry) =>
    entry.endsWith(".sql"),
  );
  const creating: string[] = [];
  for (const name of names.sort()) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    if (sql.includes(anchor)) creating.push(name);
  }
  const newest = creating.at(-1);
  assert.ok(newest, description);
  return readFile(new URL(newest, migrationsUrl), "utf8");
}

function brainMigration(): Promise<string> {
  return newestMigrationWith(
    "create table app.context_brain_versions (",
    "a migration creates the Brain tables",
  );
}

/** The text of one `create table`, up to the `\n);` that closes it. */
function tableBody(sql: string, name: string): string {
  const start = sql.indexOf(`create table app.${name} (`);
  assert.notEqual(start, -1, `${name} is created`);
  return sql.slice(start, sql.indexOf("\n);", start));
}

/** The body of one function the migration creates, up to its closing `$function$`. */
function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`create function private.${name}(`);
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

/** The text of a function's `comment on` statement. */
function commentOn(sql: string, signature: string): string {
  const start = sql.indexOf(`comment on function private.${signature} is`);
  assert.notEqual(start, -1, `${signature} has a comment`);
  const open = sql.indexOf("'", start);
  let end = open + 1;
  while (end < sql.length) {
    if (sql[end] === "'") {
      if (sql[end + 1] === "'") {
        end += 2;
        continue;
      }
      break;
    }
    end += 1;
  }
  return sql.slice(open + 1, end);
}

/** The quoted words in the `in (...)` list that follows an anchor. */
function wordsIn(text: string, anchor: string): string[] {
  const at = text.indexOf(anchor);
  assert.notEqual(at, -1, `${anchor} is present`);
  const match = /\bin \(([^)]*)\)/u.exec(text.slice(at));
  assert.ok(match, `${anchor} has a list`);
  return Array.from(match[1]!.matchAll(/'([a-z_]+)'/gu), (item) => item[1]!);
}

/** The quoted words of the `array[...]` that follows `when '<scope>' then`. */
function sectionsOf(body: string, scope: string): string[] {
  const at = body.indexOf(`when '${scope}' then array[`);
  assert.notEqual(at, -1, `${scope} sections are listed`);
  const open = body.indexOf("[", at);
  const list = body.slice(open + 1, body.indexOf("]", open));
  return Array.from(list.matchAll(/'([a-z_]+)'/gu), (item) => item[1]!);
}

/** The `a` and `b` of the first `between a and b` after an anchor. */
function rangeAfter(text: string, anchor: string): [number, number] {
  const at = text.indexOf(anchor);
  assert.notEqual(at, -1, `${anchor} is present`);
  const match = /between (\d+) and (\d+)/u.exec(text.slice(at));
  assert.ok(match, `${anchor} has a range`);
  return [Number(match[1]), Number(match[2])];
}

/** The outcomes a door's comment lists after `Outcomes:`. */
function outcomesOf(comment: string): string[] {
  const match = /Outcomes: ([a-z_, ]+)\./u.exec(comment);
  assert.ok(match, "the comment lists its outcomes");
  return match[1]!.split(", ");
}

test("the Brain has exactly the domain's scopes, sections, coverages, sources, origins and evidence kinds", async () => {
  const sql = await brainMigration();
  const sectionKeys = functionBody(sql, "context_brain_section_keys");
  assert.deepEqual(sectionsOf(sectionKeys, "company"), [
    ...contextBrainCompanySections,
  ]);
  assert.deepEqual(sectionsOf(sectionKeys, "role"), [
    ...contextBrainRoleSections,
  ]);

  const brains = tableBody(sql, "context_brains");
  assert.deepEqual(wordsIn(brains, "context_brains_scope_value_check"), [
    ...contextBrainScopes,
  ]);
  const versions = tableBody(sql, "context_brain_versions");
  assert.deepEqual(wordsIn(versions, "context_brain_versions_scope_check"), [
    ...contextBrainScopes,
  ]);
  assert.deepEqual(wordsIn(versions, "context_brain_versions_source_check"), [
    ...contextBrainVersionSources,
  ]);
  assert.deepEqual(
    wordsIn(
      tableBody(sql, "context_brain_sections"),
      "context_brain_sections_coverage_check",
    ),
    [...contextBrainCoverages],
  );
  assert.deepEqual(
    wordsIn(
      tableBody(sql, "context_brain_items"),
      "context_brain_items_origin_check",
    ),
    [...contextBrainItemOrigins],
  );
  assert.deepEqual(
    wordsIn(
      tableBody(sql, "context_brain_item_evidence"),
      "context_brain_item_evidence_kind_check",
    ),
    [...contextBrainEvidenceKinds],
  );

  const store = functionBody(sql, "store_context_brain_version");
  const sources = /p_source <> all \(array\[([^\]]*)\]\)/u.exec(store);
  assert.ok(sources, "the writer lists the sources");
  assert.deepEqual(
    Array.from(sources[1]!.matchAll(/'([a-z_]+)'/gu), (item) => item[1]),
    [...contextBrainVersionSources],
  );
  const origins = /item_origin <> all \(array\[([^\]]*)\]\)/u.exec(store);
  assert.ok(origins, "the writer lists the origins");
  assert.deepEqual(
    Array.from(origins[1]!.matchAll(/'([a-z_]+)'/gu), (item) => item[1]),
    [...contextBrainItemOrigins],
  );
  const coverages = /<> all \(array\['covered', 'not_covered'\]\)/u;
  assert.match(store, coverages);
  assert.deepEqual([...contextBrainCoverages], ["covered", "not_covered"]);
});

test("the Brain limits are the domain's", async () => {
  const sql = await brainMigration();
  const items = tableBody(sql, "context_brain_items");
  const evidence = tableBody(sql, "context_brain_item_evidence");
  const versions = tableBody(sql, "context_brain_versions");
  const store = functionBody(sql, "store_context_brain_version");

  assert.deepEqual(rangeAfter(items, "context_brain_items_text_check"), [
    1,
    contextBrainItemTextMaximumCharacters,
  ]);
  assert.deepEqual(rangeAfter(items, "context_brain_items_position_check"), [
    1,
    contextBrainItemsPerSectionMaximum,
  ]);
  assert.deepEqual(
    rangeAfter(evidence, "context_brain_item_evidence_position_check"),
    [1, contextBrainEvidencePerItemMaximum],
  );
  assert.deepEqual(
    rangeAfter(evidence, "context_brain_item_evidence_quote_check"),
    [1, contextBrainQuoteMaximumCharacters],
  );
  assert.deepEqual(
    rangeAfter(evidence, "context_brain_item_evidence_web_title_check"),
    [1, contextBrainWebTitleMaximumCharacters],
  );
  assert.deepEqual(
    rangeAfter(evidence, "context_brain_item_evidence_web_publisher_check"),
    [1, contextBrainWebPublisherMaximumCharacters],
  );
  assert.match(
    evidence,
    new RegExp(
      `char_length\\(web_url\\) <= ${contextBrainWebUrlMaximumCharacters}\\)`,
      "u",
    ),
  );
  assert.deepEqual(
    rangeAfter(versions, "context_brain_versions_item_count_check"),
    [1, contextBrainRoleSections.length * contextBrainItemsPerSectionMaximum],
  );

  assert.match(
    store,
    new RegExp(
      `item_limit constant integer := ${contextBrainItemsPerSectionMaximum};`,
      "u",
    ),
  );
  assert.match(
    store,
    new RegExp(
      `evidence_limit constant integer := ${contextBrainEvidencePerItemMaximum};`,
      "u",
    ),
  );
  assert.match(
    store,
    new RegExp(
      `char_length\\(item_text\\) not between 1 and ${contextBrainItemTextMaximumCharacters}`,
      "u",
    ),
  );
  assert.match(
    store,
    new RegExp(
      `char_length\\(quote_text\\) not between 1 and ${contextBrainQuoteMaximumCharacters}`,
      "u",
    ),
  );
  assert.match(
    store,
    new RegExp(`webUrl'\\) > ${contextBrainWebUrlMaximumCharacters}`, "u"),
  );
  assert.match(
    store,
    new RegExp(
      `'webTitle'\\) not between 1 and ${contextBrainWebTitleMaximumCharacters}`,
      "u",
    ),
  );
  assert.match(
    store,
    new RegExp(
      `'webPublisher'\\) not between 1 and ${contextBrainWebPublisherMaximumCharacters}`,
      "u",
    ),
  );

  const list = functionBody(sql, "list_context_brain_versions");
  assert.match(
    list,
    new RegExp(
      `p_limit not between 1 and ${contextBrainVersionListMaximum}`,
      "u",
    ),
  );
});

test("the stable key and the invalid-version reasons are the domain's", async () => {
  const sql = await brainMigration();
  const stableKey = "'^[a-f0-9]{32}$'";
  assert.ok(
    tableBody(sql, "context_brain_items").includes(`stable_key ~ ${stableKey}`),
  );
  assert.ok(
    functionBody(sql, "store_context_brain_version").includes(
      `'stableKey') !~ ${stableKey}`,
    ),
  );
  assert.equal(isContextBrainStableKey("a".repeat(32)), true);
  assert.equal(isContextBrainStableKey("a".repeat(31)), false);
  assert.equal(isContextBrainStableKey("A".repeat(32)), false);

  const store = functionBody(sql, "store_context_brain_version");
  const reasons = new Set(
    Array.from(store.matchAll(/'reason', '([a-z_]+)'/gu), (match) => match[1]!),
  );
  assert.deepEqual(
    [...reasons].sort(),
    [...contextBrainInvalidVersionReasons].sort(),
  );
  const comment = commentOn(
    sql,
    "store_context_brain_version(uuid, uuid, bigint, text, uuid, uuid, uuid, uuid, jsonb, jsonb, jsonb, uuid)",
  );
  for (const reason of contextBrainInvalidVersionReasons)
    assert.ok(comment.includes(reason), `the comment names ${reason}`);
});

test("the quote normalizer lists the domain's quote and white-space characters", async () => {
  const sql = await brainMigration();
  const body = functionBody(sql, "normalize_context_quote_text");

  const translated =
    /translate\(\s*p_text,\s*U&'([^']*)',\s*\$quotes\$([^$]*)\$quotes\$/u.exec(
      body,
    );
  assert.ok(translated, "the normalizer translates the typographic quotes");
  const fromCodes = Array.from(
    translated[1]!.matchAll(/\\([0-9A-F]{4})/gu),
    (match) => String.fromCodePoint(Number.parseInt(match[1]!, 16)),
  );
  assert.deepEqual(fromCodes, [
    ...contextQuoteSingleQuoteCharacters,
    ...contextQuoteDoubleQuoteCharacters,
  ]);
  assert.equal(
    translated[2],
    "'".repeat(contextQuoteSingleQuoteCharacters.length) +
      '"'.repeat(contextQuoteDoubleQuoteCharacters.length),
  );

  const run = /regexp_replace\([\s\S]*?U&'\[([^']*)\]\+'/u.exec(body);
  assert.ok(run, "the normalizer collapses a class of white space");
  const whitespace: string[] = [];
  for (const token of run[1]!.matchAll(
    /\\([0-9A-F]{4})(?:-\\([0-9A-F]{4}))?/gu,
  )) {
    const first = Number.parseInt(token[1]!, 16);
    const last = token[2] === undefined ? first : Number.parseInt(token[2], 16);
    for (let code = first; code <= last; code += 1)
      whitespace.push(String.fromCodePoint(code));
  }
  assert.deepEqual(
    [...whitespace].sort(),
    [...contextQuoteWhitespaceCharacters].sort(),
  );
});

test("the writer's contact-detail patterns agree with the domain's on its vectors", async () => {
  const sql = await brainMigration();
  const store = functionBody(sql, "store_context_brain_version");
  const email = /contact_email_pattern constant text :=\s*'([^']+)'/u.exec(
    store,
  );
  assert.ok(email, "the writer names its email pattern");
  const sources = [
    email[1]!,
    ...Array.from(
      store.matchAll(/item_text ~\*? '([^']+)'/gu),
      (match) => match[1]!,
    ).filter((source) => !source.includes("[[:cntrl:]]")),
  ];
  assert.equal(sources.length, 3, "email, phone and profile link");
  assert.ok(
    sources.every((source) => !source.includes(String.raw`\y`)),
    "no boundary treats a Unicode letter as a word character",
  );
  const patterns = sources.map(
    (source, index) => new RegExp(source, index === 1 ? "u" : "iu"),
  );
  const refused = [
    "Write to jane.doe@example.test for details",
    "Call +44 20 7946 0958 today",
    "Reach the team on (415) 555-0132",
    "See https://www.linkedin.com/in/someone for the profile",
    "See http://linkedin.com/in/someone",
    "JANE@EXAMPLE.TEST",
    "Mail \u00e9jane@example.com",
    "Mail jane@example.com\u00e9",
    "x_jane@example.test",
  ];
  const allowed = [
    "Series B in 2024 with 5+ years of experience",
    "The team grew from 40 to 120 people",
    "Founded in 1998, revenue of 12,000,000",
    "See https://www.linkedin.com/company/example for the company page",
    "Sells to mid-size logistics firms",
  ];
  for (const text of refused) {
    assert.equal(textContainsContactDetails(text), true, text);
    assert.equal(
      patterns.some((pattern) => pattern.test(text)),
      true,
      text,
    );
  }
  for (const text of allowed) {
    assert.equal(textContainsContactDetails(text), false, text);
    assert.equal(
      patterns.some((pattern) => pattern.test(text)),
      false,
      text,
    );
  }
});

test("each door's comment lists the outcomes the application and repository read", async () => {
  const sql = await brainMigration();
  const outcomes = (signature: string) => outcomesOf(commentOn(sql, signature));

  assert.deepEqual(
    outcomes(
      "publish_context_brain_version(uuid, uuid, bigint, uuid, uuid, jsonb, jsonb, jsonb, uuid)",
    ),
    [
      "published",
      "unchanged",
      "replayed",
      "stale",
      "not_found",
      "company_archived",
      "role_archived",
      "invalid_version",
      "invalid_request",
    ],
  );
  assert.deepEqual(
    outcomes(
      "store_context_brain_version(uuid, uuid, bigint, text, uuid, uuid, uuid, uuid, jsonb, jsonb, jsonb, uuid)",
    ),
    [
      "published",
      "unchanged",
      "replayed",
      "stale",
      "not_found",
      "company_archived",
      "role_archived",
      "invalid_version",
      "invalid_request",
    ],
  );
  assert.deepEqual(outcomes("load_context_brain(uuid, uuid, uuid, uuid)"), [
    "found",
    "not_built",
    "not_found",
    "invalid_request",
    "actor_forbidden",
  ]);
  assert.deepEqual(
    outcomes(
      "list_context_brain_versions(uuid, uuid, uuid, uuid, integer, integer)",
    ),
    ["listed", "not_built", "not_found", "invalid_request", "actor_forbidden"],
  );
  assert.deepEqual(outcomes("load_context_brain_for_build(uuid, uuid)"), [
    "found",
    "not_built",
    "not_found",
    "invalid_request",
  ]);

  const store = functionBody(sql, "store_context_brain_version");
  const answered = new Set(
    Array.from(
      store.matchAll(/'outcome', '([a-z_]+)'/gu),
      (match) => match[1]!,
    ),
  );
  assert.deepEqual(
    [...answered].sort(),
    outcomes(
      "publish_context_brain_version(uuid, uuid, bigint, uuid, uuid, jsonb, jsonb, jsonb, uuid)",
    ).sort(),
  );
});
