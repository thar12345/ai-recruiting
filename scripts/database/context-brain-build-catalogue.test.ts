import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  contextBrainBuildRequestedEventName,
  contextBrainComposeRequestedEventName,
  contextBrainCompositionJsonSchema,
  contextItemRemovedEventName,
} from "@provena/contracts";
import {
  contextBrainBuildComposeAttemptsMaximum,
  contextBrainBuildErrorCodes,
  contextBrainBuildExtractionWaitMinutes,
  contextBrainBuildFailureCooldownMinutes,
  contextBrainBuildLeaseSeconds,
  contextBrainBuildReasons,
  contextBrainBuildRecheckSeconds,
  contextBrainBuildRedispatchGraceMinutes,
  contextBrainBuildStatuses,
  contextBrainBuildSupersessionLimit,
  contextBrainBuildSweepBatchMaximum,
  contextBrainCompanySections,
  contextBrainCompositionDailyCallCeilingPerCompany,
  contextBrainCompositionEntryOverheadCharacters,
  contextBrainCompositionInputMaximumCharacters,
  contextBrainCompositionPaths,
  contextBrainResearchSectionMap,
} from "@provena/domain";

/**
 * PRO-734. The build vocabulary and limits are written in the domain package and as literals in the
 * Company Brain build migration. Nothing generates one from the other, so this test reads the
 * migration and fails when a literal differs from the domain value. It also pins the prompt row's
 * embedded schema to the contract, the Responses adapter's schema name to it, the events to the
 * registry, and the research section map to the one the read applies.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function migrationWith(anchor: string, description: string) {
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

function buildMigration(): Promise<string> {
  return migrationWith(
    "create table app.context_brain_builds (",
    "a migration creates the Company Brain build tables",
  );
}

function tableBody(sql: string, name: string): string {
  const start = sql.indexOf(`create table app.${name} (`);
  assert.notEqual(start, -1, `${name} is created`);
  return sql.slice(start, sql.indexOf("\n);", start));
}

function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`create function private.${name}(`);
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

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

function wordsIn(text: string, anchor: string): string[] {
  const at = text.indexOf(anchor);
  assert.notEqual(at, -1, `${anchor} is present`);
  const match = /\bin \(([^)]*)\)/u.exec(text.slice(at));
  assert.ok(match, `${anchor} has a list`);
  return Array.from(match[1]!.matchAll(/'([a-z_]+)'/gu), (item) => item[1]!);
}

function outcomesOf(comment: string): string[] {
  const match = /Outcomes: ([a-z_, ]+)\./u.exec(comment);
  assert.ok(match, "the comment lists its outcomes");
  return match[1]!.split(", ");
}

function integer(body: string, name: string): number {
  const match = new RegExp(`${name} constant integer := (\\d+);`, "u").exec(
    body,
  );
  assert.ok(match, `${name} is an integer constant`);
  return Number(match[1]);
}

function interval(body: string, name: string): string {
  const match = new RegExp(
    `${name} constant interval := interval '([^']+)';`,
    "u",
  ).exec(body);
  assert.ok(match, `${name} is an interval constant`);
  return match[1]!;
}

test("a build has exactly the domain's reasons, statuses, error codes and paths", async () => {
  const sql = await buildMigration();
  const builds = tableBody(sql, "context_brain_builds");
  assert.deepEqual(wordsIn(builds, "context_brain_builds_reason_check"), [
    ...contextBrainBuildReasons,
  ]);
  assert.deepEqual(wordsIn(builds, "context_brain_builds_status_check"), [
    ...contextBrainBuildStatuses,
  ]);
  assert.deepEqual(wordsIn(builds, "context_brain_builds_error_code_check"), [
    ...contextBrainBuildErrorCodes,
  ]);
  assert.deepEqual(wordsIn(builds, "context_brain_builds_path_check"), [
    ...contextBrainCompositionPaths,
  ]);
  assert.deepEqual(wordsIn(builds, "context_brain_builds_scope_value_check"), [
    "company",
    "role",
  ]);
});

test("a build's limits, leases and ceilings are the domain's", async () => {
  const sql = await buildMigration();
  const builds = tableBody(sql, "context_brain_builds");
  const claim = functionBody(sql, "claim_context_brain_build");
  const begin = functionBody(sql, "begin_context_brain_composition");
  const settle = functionBody(sql, "settle_context_brain_build");
  const input = functionBody(sql, "context_brain_build_input_document");
  const sweep = functionBody(sql, "queue_due_context_brain_builds");
  const due = functionBody(sql, "context_brain_build_due_reason");

  assert.match(
    builds,
    new RegExp(
      `context_brain_builds_attempt_check check \\(compose_attempt_count between 0 and ${contextBrainBuildComposeAttemptsMaximum}\\)`,
      "u",
    ),
  );
  assert.equal(integer(claim, "lease_seconds"), contextBrainBuildLeaseSeconds);
  assert.equal(integer(begin, "lease_seconds"), contextBrainBuildLeaseSeconds);
  assert.equal(integer(settle, "lease_seconds"), contextBrainBuildLeaseSeconds);
  assert.equal(
    interval(claim, "wait_limit"),
    `${contextBrainBuildExtractionWaitMinutes} minutes`,
  );
  assert.equal(
    interval(claim, "recheck"),
    `${contextBrainBuildRecheckSeconds} seconds`,
  );
  assert.equal(
    integer(begin, "attempts_maximum"),
    contextBrainBuildComposeAttemptsMaximum,
  );
  assert.equal(
    integer(begin, "daily_ceiling"),
    contextBrainCompositionDailyCallCeilingPerCompany,
  );
  assert.equal(
    integer(begin, "input_maximum"),
    contextBrainCompositionInputMaximumCharacters,
  );
  assert.equal(
    integer(input, "budget_overhead"),
    contextBrainCompositionEntryOverheadCharacters,
  );
  assert.equal(
    integer(settle, "supersession_limit"),
    contextBrainBuildSupersessionLimit,
  );
  assert.match(
    sweep,
    new RegExp(
      `p_limit not between 1 and ${contextBrainBuildSweepBatchMaximum}`,
      "u",
    ),
  );
  assert.equal(
    interval(sweep, "grace"),
    `${contextBrainBuildRedispatchGraceMinutes} minutes`,
  );
  assert.equal(
    interval(due, "cooldown"),
    `${contextBrainBuildFailureCooldownMinutes} minutes`,
  );
  assert.equal(interval(due, "failure_window"), "24 hours");
});

test("the research read applies the domain's section map and skips what the map leaves out", async () => {
  const sql = await buildMigration();
  const read = functionBody(sql, "context_brain_research_document");
  const mapped = Array.from(
    read.matchAll(/when '([a-z_]+)' then ('?[a-z_]+'?)/gu),
    (match) => [match[1]!, match[2]!.replaceAll("'", "")],
  );
  assert.deepEqual(
    mapped,
    [
      ["competitor", "competitors"],
      ["selling_point", "selling_points"],
      ["talent_source", "null"],
    ],
    "the two singular stored names are mapped and talent_source is skipped",
  );
  const differing = Object.entries(contextBrainResearchSectionMap).filter(
    ([stored, name]) => stored !== name,
  );
  assert.deepEqual(differing, [
    ["competitor", "competitors"],
    ["selling_point", "selling_points"],
  ]);
  assert.equal(
    Object.keys(contextBrainResearchSectionMap).length,
    contextBrainCompanySections.length,
  );
  for (const section of Object.values(contextBrainResearchSectionMap))
    assert.ok(
      (contextBrainCompanySections as readonly string[]).includes(section),
      section,
    );
  assert.match(
    read,
    /item_row\.origin_kind is distinct from 'legacy_unverified'/u,
  );
  assert.match(read, /current_version_id is not null/u);
  assert.doesNotMatch(read, /for (share|update)/u);
});

test("the prompt row embeds the contract's schema and the reviewed template", async () => {
  const sql = await buildMigration();
  const schema =
    /new_schema constant jsonb := \$schema\$(.*?)\$schema\$::jsonb;/su.exec(
      sql,
    );
  assert.ok(schema, "the schema is embedded");
  assert.deepEqual(JSON.parse(schema[1]!), contextBrainCompositionJsonSchema);

  const template =
    /new_prompt constant text := \$prompt\$(.*?)\$prompt\$;/su.exec(sql);
  assert.ok(template, "the template is embedded");
  const hash = createHash("sha256").update(template[1]!, "utf8").digest("hex");
  assert.match(
    sql,
    new RegExp(`reviewed_template_hash constant text := '${hash}';`, "u"),
  );
  for (const key of [
    "untrustedClientFacts",
    "untrustedWebItems",
    "untrustedPreviousItems",
    "untrustedKeptItems",
  ])
    assert.ok(template[1]!.includes(`"${key}"`), key);
  assert.ok(template[1]!.includes('starts with "untrusted"'));
  assert.ok(template[1]!.includes("the client's own facts outrank web items"));
  assert.ok(template[1]!.includes("the newer outranks the older"));

  assert.match(
    sql,
    /'ac000000-0000-4000-8000-000000000002'::uuid, 'company_context_brain_composition', 1, 'openai',\s*'gpt-5\.6-luna', new_prompt, new_schema, new_schema_hash, 'medium',/u,
  );
  const tap = await readFile(
    new URL(
      "../../supabase/tests/372_context_brain_builds.test.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.ok(
    tap.includes(`'${hash}'`),
    "the pgTAP suite pins the same template hash",
  );
});

test("the events are the registry's, and the function and adapter name what the database writes", async () => {
  const sql = await buildMigration();
  const workflow = await readFile(
    new URL(
      "../../apps/workflows/src/inngest/build-context-brain.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(workflow, /id: "build-context-brain-v1"/u);
  assert.equal(
    contextBrainBuildRequestedEventName,
    "provena/context-brain.build.requested.v1",
  );
  assert.equal(contextItemRemovedEventName, "provena/context-item.removed.v1");
  assert.equal(
    contextBrainComposeRequestedEventName,
    "provena/context-brain.compose.requested.v1",
  );
  for (const name of [
    contextBrainBuildRequestedEventName,
    contextItemRemovedEventName,
    contextBrainComposeRequestedEventName,
  ])
    assert.ok(sql.includes(`'${name}'`), name);
  const adapter = await readFile(
    new URL(
      "../../packages/integrations/src/context-brain/openai-context-composition.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(
    adapter,
    /name: `company_context_brain_composition_v\$\{request\.schemaVersion\}`/u,
  );
  assert.match(
    adapter,
    /const efforts = \["low", "medium", "high"\] as const;/u,
  );
  assert.match(
    functionBody(sql, "queue_context_brain_build_for_trigger"),
    /array\['extraction_finished', 'item_removed', 'compose_requested'\]/u,
  );
});

test("the doors list the outcomes the application and repository parse", async () => {
  const sql = await buildMigration();
  const outcomes = (signature: string) =>
    outcomesOf(commentOn(sql, signature)).sort();
  assert.deepEqual(
    outcomes(
      "queue_context_brain_build_for_trigger(uuid, uuid, text, uuid, uuid, uuid)",
    ),
    [
      "already_settled",
      "company_archived",
      "coalesced",
      "invalid_request",
      "not_found",
      "queued",
      "role_scope_unsupported",
    ].sort(),
  );
  assert.deepEqual(outcomes("claim_context_brain_build(uuid, text)"), [
    "already_settled",
    "busy",
    "claimed",
    "company_unavailable",
    "invalid_request",
    "not_found",
    "waiting",
  ]);
  assert.deepEqual(outcomes("begin_context_brain_composition(uuid, text)"), [
    "begun",
    "failed",
    "invalid_request",
    "not_found",
    "nothing_to_build",
    "stale",
    "unchanged",
  ]);
  assert.deepEqual(
    outcomes(
      "settle_context_brain_build(uuid, text, jsonb, text, text, boolean, jsonb, jsonb, jsonb, uuid)",
    ),
    [
      "failed",
      "invalid_request",
      "not_found",
      "published",
      "retry",
      "stale",
      "superseded",
      "unchanged",
    ],
  );
  assert.deepEqual(outcomes("dead_letter_context_brain_build(uuid, text)"), [
    "dead_lettered",
    "invalid_request",
    "not_eligible",
    "replayed",
  ]);
  assert.deepEqual(outcomes("queue_due_context_brain_builds(integer, uuid)"), [
    "invalid_request",
    "queued",
  ]);
  assert.deepEqual(
    outcomes("request_context_brain_build(uuid, uuid, uuid, uuid, uuid)"),
    [
      "actor_forbidden",
      "coalesced",
      "company_archived",
      "invalid_request",
      "not_found",
      "queued",
    ],
  );
});

test("the settle door takes the failure codes of a call and the counts the application sends", async () => {
  const sql = await buildMigration();
  const settle = functionBody(sql, "settle_context_brain_build");
  const failures = /failure_codes constant text\[\] := array\[([^\]]*)\]/u.exec(
    settle,
  );
  assert.ok(failures, "the door lists the failure codes of a call");
  const codes = Array.from(
    failures[1]!.matchAll(/'([a-z_]+)'/gu),
    (item) => item[1],
  );
  assert.deepEqual(codes, [
    "configuration_unavailable",
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_incomplete",
    "provider_permission_denied",
    "provider_rate_limited",
    "provider_refused",
    "provider_timeout",
    "provider_unavailable",
    "provider_unknown_failure",
    "context_brain_composition_output_invalid",
  ]);
  for (const code of codes)
    assert.ok(
      (contextBrainBuildErrorCodes as readonly string[]).includes(code!),
      code,
    );
  assert.match(
    settle,
    /count_keys constant text\[\] := array\['conflicts', 'dropped', 'kept', 'proposed', 'refused'\]/u,
  );
  assert.match(
    settle,
    /run_keys constant text\[\] := array\[\s*'aiRunId', 'costCalculationStatus', 'costMicroUsd', 'errorCode', 'inputTokenCount', 'outcome',\s*'outputTokenCount', 'providerResponseId', 'usageMeasurementStatus'\]/u,
  );
});
