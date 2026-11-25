import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingChatComparabilities,
  autonomousSourcingLabelSources,
  autonomousSourcingReviewMetricsWindows,
  candidacyOrigins,
} from "@provena/domain";

/**
 * PRO-661. The outcome metrics door writes the vocabulary of its document as literals: the
 * windows it accepts, the candidacy origins and label sources it counts, the comparabilities
 * it assigns, the run sources it reads and the keys by which it finds a chat judge's AI runs
 * and an agent turn's focus. Nothing generates one from the other, so this test reads the
 * newest migration that defines the door and the migrations that define what it reads, and
 * fails when a literal differs. A new origin, source or comparability extends the migration
 * and the domain together.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function newestMigrationWith(needle: string): Promise<string> {
  const names = (await readdir(migrationsUrl))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .reverse();
  for (const name of names) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    if (sql.includes(needle)) return sql;
  }
  throw new Error(`No migration contains ${needle}.`);
}

async function oldestMigrationWith(needle: string): Promise<string> {
  const names = (await readdir(migrationsUrl))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  for (const name of names) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    if (sql.includes(needle)) return sql;
  }
  throw new Error(`No migration contains ${needle}.`);
}

async function doorDefinition(): Promise<string> {
  return newestMigrationWith(
    "create function private.load_autonomous_sourcing_outcome_metrics(",
  );
}

function assertFound(sql: string, pattern: RegExp, message: string): void {
  assert.ok(pattern.test(sql), message);
}

function distinct(values: Iterable<string>): readonly string[] {
  return [...new Set(values)];
}

test("the door accepts exactly the domain's day windows", async () => {
  const sql = await doorDefinition();
  const found = /p_window_days not in \(([0-9, ]+)\)/u.exec(sql);
  assert.ok(found, "the window check is present");
  assert.deepEqual(
    found[1]!.split(",").map((day) => Number(day.trim())),
    autonomousSourcingReviewMetricsWindows.filter((window) => window !== "all"),
  );
});

test("the door counts the outcomes of exactly the domain's candidacy origins", async () => {
  const sql = await doorDefinition();
  assert.deepEqual(
    distinct(
      Array.from(
        sql.matchAll(/outcome_row\.origin = '([a-z_]+)'/gu),
        (match) => match[1]!,
      ),
    ),
    [...candidacyOrigins],
  );
  for (const origin of candidacyOrigins) {
    assert.ok(
      sql.includes(`'${origin}', pg_catalog.jsonb_build_object(`) ||
        sql.includes(`'${origin}', pg_catalog.jsonb_build_object(\n`),
      `the document has a set of counts for ${origin}`,
    );
  }
});

test("the door splits labels by exactly the domain's label sources", async () => {
  const sql = await doorDefinition();
  assert.deepEqual(
    distinct(
      Array.from(
        sql.matchAll(/outcome_row\.label_source = '([a-z_]+)'/gu),
        (match) => match[1]!,
      ),
    ).sort(),
    [...autonomousSourcingLabelSources].sort(),
  );
});

test("the door assigns exactly the domain's comparabilities", async () => {
  const sql = await doorDefinition();
  const chatRoles = /chat_roles as \(([\s\S]*?)\n {2}\),/u.exec(sql);
  assert.ok(chatRoles, "the chat roles are present");
  assert.deepEqual(
    distinct(
      Array.from(
        chatRoles[1]!.matchAll(/then '([a-z_]+)'|else '([a-z_]+)'/gu),
        (match) => match[1] ?? match[2]!,
      ),
    ).sort(),
    [...autonomousSourcingChatComparabilities].sort(),
  );
  const counts =
    /'roleCounts', pg_catalog\.jsonb_build_object\(([\s\S]*?)\)/u.exec(sql);
  assert.ok(counts, "the role counts are present");
  assert.deepEqual(
    Array.from(counts[1]!.matchAll(/'([a-z_]+)',/gu), (match) => match[1]!),
    [...autonomousSourcingChatComparabilities],
  );
});

test("the door reads the search run sources the database defines", async () => {
  const sql = await doorDefinition();
  // The door asks the helper which runs search and calls the one Exa label Exa: every other search
  // source is Crustdata, so a third search source would have to be named here and in the helper.
  assertFound(
    sql,
    /private\.is_search_run_source\(run_row\.source\)/u,
    "the door selects the search runs through the helper",
  );
  assert.deepEqual(
    distinct(
      Array.from(
        sql.matchAll(/search_run\.source (?:<>|=) '([a-z_]+)'/gu),
        (match) => match[1]!,
      ),
    ),
    ["exa_search"],
  );
  const baseline = await oldestMigrationWith("create type app.run_source");
  assertFound(
    baseline,
    /create type app\.run_source as enum \([^)]*'crust_search'/u,
    "the baseline enum holds crust_search",
  );
  const exa = await oldestMigrationWith("add value 'exa_search'");
  assertFound(
    exa,
    /alter type app\.run_source add value 'exa_search'/u,
    "a migration adds exa_search to the enum",
  );
  const searchSources = await newestMigrationWith(
    "create function private.is_search_run_source(",
  );
  assertFound(
    searchSources,
    /p_source::pg_catalog\.text in \('crust_search', 'exa_search'\)/u,
    "the helper names exactly the two search sources",
  );
});

test("the judge's AI runs are found by the capability and key the begin door writes", async () => {
  const sql = await doorDefinition();
  assertFound(
    sql,
    /ai_row\.capability = 'sourcing_profile_judgement'/u,
    "the door finds the judge's AI runs by capability",
  );
  assertFound(
    sql,
    /ai_row\.idempotency_key = batch_row\.evaluation_job_id::text \|\| ':'\s*\|\| batch_row\.batch_index::text \|\| ':' \|\| attempt\.attempt_number::text/u,
    "the door builds the key <job>:<batch>:<attempt>",
  );
  const begin = await oldestMigrationWith(
    "values(new_ai_run_id,'sourcing_profile_judgement'",
  );
  assertFound(
    begin,
    /p_job_id::text\|\|':'\|\|p_batch_index::text\|\|':'\|\|\(batch_record\.attempt_count\+1\)::text/u,
    "the begin door writes the key <job>:<batch>:<attempt>",
  );
});

test("an agent turn's focus is read from the audit the focus door writes", async () => {
  const sql = await doorDefinition();
  assertFound(
    sql,
    /audit_row\.action = 'agent\.conversation_focus_set'/u,
    "the focus audit has the shape the door reads",
  );
  assertFound(
    sql,
    /audit_row\.resource_type = 'agent_conversation'/u,
    "the focus audit has the shape the door reads",
  );
  assertFound(
    sql,
    /audit_row\.after_json ->> 'roleId'/u,
    "the focus audit has the shape the door reads",
  );
  const storage = await oldestMigrationWith("'agent.conversation_focus_set'");
  assertFound(
    storage,
    /'agent\.conversation_focus_set', 'agent_conversation', p_conversation_id,/u,
    "the focus audit has the shape the door reads",
  );
  assertFound(
    storage,
    /pg_catalog\.jsonb_build_object\(\s*'companyId', p_company_id, 'roleId', p_role_id, 'focusSource', p_source\)/u,
    "the focus audit has the shape the door reads",
  );
});
