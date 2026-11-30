import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  contextBrainBuildRequestedEventName,
  contextBrainComposeRequestedEventName,
  contextBrainCompositionJsonSchema,
  contextItemRemovedEventName,
  roleContextBrainCompositionJsonSchema,
} from "@provena/contracts";
import {
  contextBrainBuildComposeAttemptsMaximum,
  contextBrainBuildErrorCodes,
  contextBrainBuildExtractionWaitMinutes,
  contextBrainBuildFailureCooldownMinutes,
  contextBrainBuildItemsMaximum,
  contextBrainBuildLeaseSeconds,
  contextBrainBuildReasons,
  contextBrainBuildRecheckSeconds,
  contextBrainBuildRedispatchGraceMinutes,
  contextBrainBuildRunsMaximum,
  contextBrainBuildStatuses,
  contextBrainBuildSupersessionLimit,
  contextBrainBuildSweepBatchMaximum,
  contextBrainCompanySections,
  contextBrainCompositionDailyCallCeilingPerCompany,
  contextBrainCompositionEntryOverheadCharacters,
  contextBrainCompositionInputMaximumCharacters,
  contextBrainCompositionPaths,
  contextBrainResearchSectionMap,
  contextBrainRoleSections,
  contextItemKinds,
  roleContextMustHaveHedgePhrases,
  roleContextSourceRankByKind,
} from "@provena/domain";

/**
 * PRO-734 and PRO-735. The build vocabulary and limits are written in the domain package and as
 * literals in the Company Brain build migration and the Role Brain build migration that replaces some
 * of its doors. Nothing generates one from the other, so this test reads the migrations and fails when
 * a literal differs from the domain value. It reads the newest definition of every object, because a
 * later migration replaces a door and re-adds a constraint, and it also pins the prompt rows'
 * embedded schemas to the contracts, the Responses adapter's schema name to them, the events to the
 * registry, the Role source ranks and hedge phrases to what the prompt says, and the research
 * section map to the one the read applies.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

type Migration = Readonly<{ name: string; sql: string }>;

async function migrations(): Promise<readonly Migration[]> {
  const names = (await readdir(migrationsUrl)).filter((entry) =>
    entry.endsWith(".sql"),
  );
  return Promise.all(
    names.sort().map(async (name) => ({
      name,
      sql: await readFile(new URL(name, migrationsUrl), "utf8"),
    })),
  );
}

/** The newest migration that contains the anchor. */
async function migrationWith(anchor: string, description: string) {
  const newest = (await migrations()).findLast((migration) =>
    migration.sql.includes(anchor),
  );
  assert.ok(newest, description);
  return newest.sql;
}

/** The migration that creates the build tables, whose table bodies hold the checks that never changed. */
function buildMigration(): Promise<string> {
  return migrationWith(
    "create table app.context_brain_builds (",
    "a migration creates the Company Brain build tables",
  );
}

/** The migration that last re-adds the error code check. */
function errorCodeMigration(): Promise<string> {
  return migrationWith(
    "add constraint context_brain_builds_error_code_check check (",
    "a migration re-adds the error code check",
  );
}

/** The newest migration that holds a comment for the door, so its outcome list is the current one. */
function commentMigration(signature: string): Promise<string> {
  return migrationWith(
    `comment on function private.${signature} is`,
    `${signature} has a comment`,
  );
}

function tableBody(sql: string, name: string): string {
  const start = sql.indexOf(`create table app.${name} (`);
  assert.notEqual(start, -1, `${name} is created`);
  return sql.slice(start, sql.indexOf("\n);", start));
}

/**
 * The newest definition of a function, created or replaced. A name with two signatures takes
 * `accept` to say which one it wants, by the text of its definition.
 */
async function newestFunction(
  name: string,
  accept: (text: string) => boolean = () => true,
): Promise<string> {
  const pattern = new RegExp(
    `create (?:or replace )?function private\\.${name}\\(`,
    "gu",
  );
  let found: string | null = null;
  for (const migration of await migrations())
    for (const match of migration.sql.matchAll(pattern)) {
      const end = migration.sql.indexOf(
        "$function$;",
        migration.sql.indexOf("$function$", match.index) + 1,
      );
      assert.notEqual(end, -1, `${name} ends`);
      const text = migration.sql.slice(match.index, end);
      if (accept(text)) found = text;
    }
  assert.ok(found, `${name} is created`);
  return found;
}

const elevenArguments = (text: string) => text.includes("p_seniority_band");
const tenArguments = (text: string) => !text.includes("p_seniority_band");

async function commentOn(signature: string): Promise<string> {
  const sql = await commentMigration(signature);
  const start = sql.indexOf(`comment on function private.${signature} is`);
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
  const builds = tableBody(await buildMigration(), "context_brain_builds");
  assert.deepEqual(wordsIn(builds, "context_brain_builds_reason_check"), [
    ...contextBrainBuildReasons,
  ]);
  assert.deepEqual(wordsIn(builds, "context_brain_builds_status_check"), [
    ...contextBrainBuildStatuses,
  ]);
  assert.deepEqual(
    wordsIn(
      await errorCodeMigration(),
      "add constraint context_brain_builds_error_code_check check (",
    ),
    [...contextBrainBuildErrorCodes],
  );
  assert.deepEqual(wordsIn(builds, "context_brain_builds_path_check"), [
    ...contextBrainCompositionPaths,
  ]);
  assert.deepEqual(wordsIn(builds, "context_brain_builds_scope_value_check"), [
    "company",
    "role",
  ]);
  const roleSql = await migrationWith(
    "context_brain_builds_band_outcome_check",
    "a migration adds the band outcome check",
  );
  assert.deepEqual(
    wordsIn(roleSql, "context_brain_builds_band_outcome_check"),
    ["proposed", "unsupported"],
  );
});

test("a build's limits, leases and ceilings are the domain's", async () => {
  const builds = tableBody(await buildMigration(), "context_brain_builds");
  const claim = await newestFunction("claim_context_brain_build");
  const begin = await newestFunction("begin_context_brain_composition");
  const settle = await newestFunction(
    "settle_context_brain_build",
    elevenArguments,
  );
  const input = await newestFunction("context_brain_build_input_document");
  const roleInput = await newestFunction(
    "role_context_brain_build_input_document",
  );
  const sweep = await newestFunction("queue_due_context_brain_builds");
  const due = await newestFunction("context_brain_build_due_reason");
  const roleDue = await newestFunction("role_context_brain_build_due_reason");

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
  for (const body of [input, roleInput])
    assert.equal(
      integer(body, "budget_overhead"),
      contextBrainCompositionEntryOverheadCharacters,
    );
  assert.equal(
    integer(settle, "supersession_limit"),
    contextBrainBuildSupersessionLimit,
  );
  assert.equal(integer(settle, "runs_maximum"), contextBrainBuildRunsMaximum);
  assert.equal(integer(settle, "items_maximum"), contextBrainBuildItemsMaximum);
  assert.equal(contextBrainBuildRunsMaximum, contextBrainRoleSections.length);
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
  for (const body of [due, roleDue]) {
    assert.equal(
      interval(body, "cooldown"),
      `${contextBrainBuildFailureCooldownMinutes} minutes`,
    );
    assert.equal(interval(body, "failure_window"), "24 hours");
  }
});

test("the research read applies the domain's section map and skips what the map leaves out", async () => {
  const read = await newestFunction("context_brain_research_document");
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

async function promptRow(capability: string) {
  const sql = await migrationWith(
    `where prompt_row.capability = '${capability}' and prompt_row.version_number = 1;`,
    `a migration ships ${capability}`,
  );
  const schema =
    /new_schema constant jsonb := \$schema\$(.*?)\$schema\$::jsonb;/su.exec(
      sql,
    );
  assert.ok(schema, "the schema is embedded");
  const template =
    /new_prompt constant text := \$prompt\$(.*?)\$prompt\$;/su.exec(sql);
  assert.ok(template, "the template is embedded");
  return {
    sql,
    schema: JSON.parse(schema[1]!) as unknown,
    template: template[1]!,
  };
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

async function tapSuite(name: string): Promise<string> {
  return readFile(
    new URL(`../../supabase/tests/${name}`, import.meta.url),
    "utf8",
  );
}

test("the Company prompt row embeds the contract's schema and the reviewed template", async () => {
  const { sql, schema, template } = await promptRow(
    "company_context_brain_composition",
  );
  assert.deepEqual(schema, contextBrainCompositionJsonSchema);
  const hash = sha256(template);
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
    assert.ok(template.includes(`"${key}"`), key);
  assert.ok(template.includes('starts with "untrusted"'));
  assert.ok(template.includes("the client's own facts outrank web items"));
  assert.ok(template.includes("the newer outranks the older"));

  assert.match(
    sql,
    /'ac000000-0000-4000-8000-000000000002'::uuid, 'company_context_brain_composition', 1, 'openai',\s*'gpt-5\.6-luna', new_prompt, new_schema, new_schema_hash, 'medium',/u,
  );
  assert.ok(
    (await tapSuite("372_context_brain_builds.test.sql")).includes(`'${hash}'`),
    "the pgTAP suite pins the same template hash",
  );
});

test("the Role prompt row embeds the contract's schema and the reviewed template", async () => {
  const { sql, schema, template } = await promptRow(
    "role_context_brain_composition",
  );
  assert.deepEqual(schema, roleContextBrainCompositionJsonSchema);
  const hash = sha256(template);
  assert.match(
    sql,
    new RegExp(`reviewed_template_hash constant text := '${hash}';`, "u"),
  );
  for (const key of [
    "untrustedRoleFacts",
    "untrustedPreviousItems",
    "untrustedKeptItems",
    "untrustedCompanySellingPoints",
  ])
    assert.ok(template.includes(`"${key}"`), key);
  assert.ok(template.includes('starts with "untrusted"'));
  assert.ok(template.includes("outranks a job description or a document"));
  assert.ok(template.includes("the newer outranks the older"));
  assert.ok(
    template.includes('"must_have" only when the source states it as required'),
  );
  assert.ok(template.includes("never as an age"));
  assert.ok(
    template.includes("Never infer, convert, round or abbreviate a figure"),
  );
  assert.ok(template.includes("Never copy one as an item and never cite it"));
  for (const phrase of ["Ideally", "nice if", "preferably", "a plus"])
    assert.ok(template.includes(`"${phrase}"`), phrase);

  assert.match(
    sql,
    /'ac000000-0000-4000-8000-000000000003'::uuid, 'role_context_brain_composition', 1, 'openai',\s*'gpt-5\.6-luna', new_prompt, new_schema, new_schema_hash, 'medium',/u,
  );
  assert.ok(
    (await tapSuite("373_role_context_brain_builds.test.sql")).includes(
      `'${hash}'`,
    ),
    "the pgTAP suite pins the same template hash",
  );
});

test("the Role rules the code applies are the ones the prompt tells the model", async () => {
  assert.deepEqual(
    Object.keys(roleContextSourceRankByKind).sort(),
    [...contextItemKinds].sort(),
    "every item kind has a source rank",
  );
  const itemsSql = await migrationWith(
    "create table app.context_items (",
    "a migration creates the context items",
  );
  assert.deepEqual(wordsIn(itemsSql, "context_items_kind_check"), [
    ...contextItemKinds,
  ]);
  assert.deepEqual(
    [...roleContextMustHaveHedgePhrases],
    [
      "ideally",
      "nice if",
      "nice to have",
      "nice-to-have",
      "preferably",
      "preferred",
      "a plus",
      "bonus",
      "would be great",
      "desirable",
      "if possible",
    ],
    "a change to the hedge phrases is a change to what a must-have is, and needs a review",
  );
});

test("the events are the registry's, and the function and adapter name what the database writes", async () => {
  const sql = await migrationWith(
    "create function private.queue_context_brain_build(",
    "a migration creates the queue door",
  );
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
  const queue = await newestFunction("queue_context_brain_build");
  assert.ok(
    queue.includes(`'${contextBrainComposeRequestedEventName}'`) ||
      sql.includes(`'${contextBrainComposeRequestedEventName}'`),
  );
  for (const name of [
    contextBrainBuildRequestedEventName,
    contextItemRemovedEventName,
  ])
    assert.ok(
      (await newestFunction("queue_context_brain_build_for_trigger")).includes(
        `'${name}'`,
      ),
      name,
    );
  const adapter = await readFile(
    new URL(
      "../../packages/integrations/src/context-brain/openai-context-composition.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(
    adapter,
    /name: `\$\{request\.input\.scope\}_context_brain_composition_v\$\{request\.schemaVersion\}`/u,
  );
  assert.match(
    adapter,
    /const efforts = \["low", "medium", "high"\] as const;/u,
  );
  assert.match(
    await newestFunction("queue_context_brain_build_for_trigger"),
    /array\['extraction_finished', 'item_removed', 'compose_requested'\]/u,
  );
});

test("the doors list the outcomes the application and repository parse", async () => {
  const outcomes = async (signature: string) =>
    outcomesOf(await commentOn(signature)).sort();
  assert.deepEqual(
    await outcomes(
      "queue_context_brain_build_for_trigger(uuid, uuid, text, uuid, uuid, uuid)",
    ),
    [
      "already_settled",
      "coalesced",
      "company_archived",
      "invalid_request",
      "not_found",
      "queued",
      "role_archived",
    ],
  );
  assert.deepEqual(await outcomes("claim_context_brain_build(uuid, text)"), [
    "already_settled",
    "busy",
    "claimed",
    "company_unavailable",
    "invalid_request",
    "not_found",
    "role_unavailable",
    "waiting",
  ]);
  assert.deepEqual(
    await outcomes("begin_context_brain_composition(uuid, text)"),
    [
      "begun",
      "failed",
      "invalid_request",
      "not_found",
      "nothing_to_build",
      "stale",
      "unchanged",
    ],
  );
  const settled = [
    "failed",
    "invalid_request",
    "not_found",
    "published",
    "retry",
    "stale",
    "superseded",
    "unchanged",
  ];
  assert.deepEqual(
    await outcomes(
      "settle_context_brain_build(uuid, text, jsonb, text, text, boolean, jsonb, jsonb, jsonb, jsonb, uuid)",
    ),
    settled,
  );
  assert.deepEqual(
    await outcomes("dead_letter_context_brain_build(uuid, text)"),
    ["dead_lettered", "invalid_request", "not_eligible", "replayed"],
  );
  assert.deepEqual(
    await outcomes("queue_due_context_brain_builds(integer, uuid)"),
    ["invalid_request", "queued"],
  );
  assert.deepEqual(
    await outcomes("request_context_brain_build(uuid, uuid, uuid, uuid, uuid)"),
    [
      "actor_forbidden",
      "coalesced",
      "company_archived",
      "invalid_request",
      "not_found",
      "queued",
      "role_archived",
    ],
  );
});

test("the settle door takes the failure codes of a call and the counts the application sends", async () => {
  const settle = await newestFunction(
    "settle_context_brain_build",
    elevenArguments,
  );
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

test("the ten-argument settle door only calls the eleven-argument one with no band", async () => {
  const wrapper = await newestFunction(
    "settle_context_brain_build",
    tenArguments,
  );
  assert.match(wrapper, /p_items, null::jsonb, p_correlation_id\)/u);
  assert.doesNotMatch(wrapper, /publish_context_brain_version/u);
});
