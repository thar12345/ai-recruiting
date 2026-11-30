import { randomUUID } from "node:crypto";

import { InngestTestEngine } from "@inngest/test";
import { createDatabase, type Database } from "@provena/database";
import {
  companyBrainCorpus,
  companyBrainCorpusAnswer,
  compositionAnswer,
  extractionAnswer,
  FakeContextBrainComposer,
  FakeContextItemExtractor,
} from "@provena/testkit";
import { Inngest } from "inngest";
import { Client, type QueryResult, type QueryResultRow } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../../../scripts/database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../../../scripts/database/local-supabase-topology.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";
import {
  reportWorkflowRuntimeChildFailure,
  type WorkflowRuntimeChildStage,
} from "../../../scripts/local/workflow-runtime-diagnostics.js";
import { createBuildContextBrain } from "../src/inngest/build-context-brain.js";
import { createExtractContextItem } from "../src/inngest/extract-context-item.js";

const failureMessage =
  "The local Company Brain build integration check failed.";
const extractionEventName = "provena/context-item.extraction.requested.v1";
const buildEventName = "provena/context-brain.build.requested.v1";
const removedEventName = "provena/context-item.removed.v1";
const funding = companyBrainCorpus.documents.find(
  (document) => document.key === "funding",
)!;

export interface BuildFixture {
  readonly authUserId: string;
  readonly brainId: string;
  readonly companyId: string;
  readonly correlationId: string;
  readonly itemIds: readonly string[];
  readonly memberId: string;
  readonly researchVersionId: string;
}

function fail(): never {
  throw new Error(failureMessage);
}

export function buildFixture(): BuildFixture {
  return Object.freeze({
    authUserId: randomUUID(),
    brainId: randomUUID(),
    companyId: randomUUID(),
    correlationId: randomUUID(),
    itemIds: Object.freeze(
      companyBrainCorpus.documents.map(() => randomUUID()),
    ),
    memberId: randomUUID(),
    researchVersionId: randomUUID(),
  });
}

const storedSections = [
  "what_they_do",
  "customers_and_business_model",
  "competitor",
  "technology_and_engineering",
  "stage_and_funding",
  "growth_and_momentum",
  "founders_and_team",
  "selling_point",
  "talent_source",
] as const;

/** Runs the owner's queries as the owner role, the one that may read and change every table. */
async function asMigrator<T>(
  owner: Client,
  work: () => Promise<T>,
): Promise<T> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    const value = await work();
    await owner.query("commit");
    return value;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

function ownerQuery<R extends QueryResultRow>(
  owner: Client,
  sql: string,
  params: readonly unknown[],
): Promise<QueryResult<R>> {
  return asMigrator(owner, () => owner.query<R>(sql, [...params]));
}

async function outbox(
  owner: Client,
  input: BuildFixture,
  id: string,
  type: string,
  aggregateId: string,
  recordId: string,
): Promise<void> {
  await owner.query(
    `insert into app.outbox_events (
       id, aggregate_type, aggregate_id, event_type, payload_json,
       payload_schema_version, idempotency_key, correlation_id
     ) values (
       $1::uuid, 'context_item', $2::uuid, $3::text,
       pg_catalog.jsonb_build_object(
         'schemaVersion', 1, 'correlationId', $4::uuid, 'causationId', null,
         'outboxEventId', $1::uuid, 'companyId', $5::uuid, 'roleId', null,
         'candidacyId', null, 'recordId', $6::uuid),
       1, $7::text, $4::uuid)`,
    [
      id,
      aggregateId,
      type,
      input.correlationId,
      input.companyId,
      recordId,
      `build-integration:${id}`,
    ],
  );
}

export async function insertBuildFixture(
  owner: Client,
  input: BuildFixture,
): Promise<void> {
  const suffix = input.companyId.replaceAll("-", "");
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users (id) values ($1::uuid)", [
      input.authUserId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members (id, auth_user_id, email, display_name, status)
       values ($1::uuid, $2::uuid, $3::text, 'Synthetic Build Operator', 'active')`,
      [
        input.memberId,
        input.authUserId,
        `context-build-${suffix}@example.invalid`,
      ],
    );
    await owner.query(
      `insert into app.companies (id, name, slug, status, time_zone, created_by_member_id)
       values ($1::uuid, 'Synthetic Build Company', $2::text, 'active', 'UTC', $3::uuid)`,
      [input.companyId, `context-build-${suffix}`, input.memberId],
    );

    const researchSections = new Set(
      companyBrainCorpus.research.map((item) => item.storedSection),
    );
    await owner.query(
      "insert into app.company_brains (id, company_id) values ($1::uuid, $2::uuid)",
      [input.brainId, input.companyId],
    );
    await owner.query(
      `insert into app.company_brain_versions (
         id, company_brain_id, version_number, source, schema_version,
         content_checksum, section_coverage_json, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 1, 'human_edit', 3, pg_catalog.repeat('a', 64),
         (select pg_catalog.jsonb_object_agg(section, pg_catalog.jsonb_build_object(
            'coverage', case when section = any ($4::text[]) then 'supported' else 'unknown' end,
            'provenance', 'cpl_edited', 'researched_at', null,
            'human_edit_reason', 'Checked source details'))
          from pg_catalog.unnest($5::text[]) as section),
         $3::uuid)`,
      [
        input.researchVersionId,
        input.brainId,
        input.memberId,
        [...researchSections],
        [...storedSections],
      ],
    );
    for (const [index, research] of companyBrainCorpus.research.entries()) {
      const researchItemId = randomUUID();
      await owner.query(
        `insert into app.company_brain_items (
           id, company_brain_version_id, section, display_text, ordinal,
           stable_key, origin_kind
         ) values ($1::uuid, $2::uuid, $3::text, $4::text, 0, $5::text, 'web_researched')`,
        [
          researchItemId,
          input.researchVersionId,
          research.storedSection,
          research.text,
          `${research.storedSection}:${index}`,
        ],
      );
      await owner.query(
        `insert into app.company_brain_sources (
           company_brain_version_id, company_brain_item_id, url, title, publisher,
           published_at, retrieved_at, content_checksum
         ) values ($1::uuid, $2::uuid, $3::text, $4::text, $5::text, $6::timestamptz,
           pg_catalog.now(), pg_catalog.repeat('c', 64))`,
        [
          input.researchVersionId,
          researchItemId,
          research.source.url,
          research.source.title,
          research.source.publisher,
          `${research.source.publishedOn}T00:00:00Z`,
        ],
      );
    }
    await owner.query(
      `update app.company_brains set current_version_id = $1::uuid, lock_version = 1
       where id = $2::uuid`,
      [input.researchVersionId, input.brainId],
    );

    for (const [index, document] of companyBrainCorpus.documents.entries()) {
      const itemId = input.itemIds[index]!;
      const body = document.segments.join("\n");
      await owner.query(
        `insert into app.context_items (
           id, company_id, role_id, added_by_member_id, provenance, kind, source_group,
           origin_label, title, source_dated_on, part_count, content, content_sha256,
           byte_length, segment_count, status, received_at, receiving_expires_at,
           completed_at, correlation_id
         ) values (
           $1::uuid, $2::uuid, null, $3::uuid, 'member', 'document', 'member_upload',
           'Member upload', $4::text, $5::date, 1, $6::text,
           pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to($6::text, 'UTF8')), 'hex'),
           pg_catalog.octet_length($6::text), $7::integer, 'complete',
           pg_catalog.now() - interval '2 hours',
           pg_catalog.now() - interval '2 hours' + interval '24 hours',
           pg_catalog.now() - interval '1 hour', $8::uuid)`,
        [
          itemId,
          input.companyId,
          input.memberId,
          `${document.title} ${suffix.slice(0, 8)}`,
          document.datedOn,
          body,
          document.segments.length,
          input.correlationId,
        ],
      );
      await owner.query(
        `insert into app.context_item_segments (item_id, position, text)
         select $1::uuid, segment.ordinality, segment.body
         from pg_catalog.unnest($2::text[]) with ordinality as segment(body, ordinality)`,
        [itemId, document.segments],
      );
      await outbox(
        owner,
        input,
        extractionEventId(input, index),
        extractionEventName,
        itemId,
        itemId,
      );
    }
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

function extractionEventId(input: BuildFixture, index: number): string {
  return `${input.companyId.slice(0, 24)}${(index + 1).toString().padStart(12, "0")}`;
}

function removedEventId(input: BuildFixture): string {
  return `${input.companyId.slice(0, 24)}${"9".padStart(12, "9")}`;
}

interface ResearchFingerprint {
  readonly fingerprint: string;
}

async function researchFingerprint(
  owner: Client,
  input: BuildFixture,
): Promise<string> {
  const result = await ownerQuery<ResearchFingerprint>(
    owner,
    `select pg_catalog.md5(
       coalesce((select pg_catalog.string_agg(brain_row::text, '|' order by brain_row.id)
         from app.company_brains as brain_row where brain_row.company_id = $1::uuid), '')
       || coalesce((select pg_catalog.string_agg(version_row::text, '|' order by version_row.id)
         from app.company_brain_versions as version_row where version_row.company_brain_id = $2::uuid), '')
       || coalesce((select pg_catalog.string_agg(item_row::text, '|' order by item_row.id)
         from app.company_brain_items as item_row where item_row.company_brain_version_id = $3::uuid), '')
       || coalesce((select pg_catalog.string_agg(source_row::text, '|' order by source_row.id)
         from app.company_brain_sources as source_row where source_row.company_brain_version_id = $3::uuid), ''))
       as fingerprint`,
    [input.companyId, input.brainId, input.researchVersionId],
  );
  return result.rows[0]!.fingerprint;
}

const sleeps = () =>
  [
    "debounce-context-brain-build",
    ...Array.from(
      { length: 20 },
      (_, index) => `wait-context-brain-build-${index + 1}`,
    ),
  ].map((id) => ({ handler: () => undefined, id }));

export async function exerciseBuild(
  owner: Client,
  worker: Database,
  input: BuildFixture,
): Promise<void> {
  const before = await researchFingerprint(owner, input);

  // The real extraction function reads each document with a scripted model and keeps its facts.
  const extractor = new FakeContextItemExtractor(
    companyBrainCorpus.documents.map((document) =>
      extractionAnswer(
        document.facts.map((fact) => ({
          scope: "company",
          roleRef: null,
          section: fact.section,
          subject: "organisation",
          statement: fact.statement,
          quotes: [{ segment: fact.segment, text: fact.quote }],
        })),
      ),
    ),
  );
  const extract = createExtractContextItem(
    new Inngest({ id: "local-context-build-extraction", isDev: true }),
    worker,
    extractor,
    true,
  );
  for (const [index, itemId] of input.itemIds.entries()) {
    const extracted = await new InngestTestEngine({
      function: extract,
      transformCtx: (ctx) => ({
        ...ctx,
        runId: `integration-extract-${index}`,
      }),
    }).execute({
      events: [
        {
          data: {
            candidacyId: null,
            causationId: null,
            companyId: input.companyId,
            correlationId: input.correlationId,
            outboxEventId: extractionEventId(input, index),
            recordId: itemId,
            roleId: null,
            schemaVersion: 1,
          },
          name: extractionEventName,
        },
      ],
    });
    if (
      extracted.error !== undefined ||
      (extracted.result as { outcome?: string }).outcome !== "extracted"
    )
      fail();
  }

  // Each extraction asked for one Company Brain build; the first one's event starts it.
  const requests = await ownerQuery<{ id: string; payload: unknown }>(
    owner,
    `select event_row.id::text as id, event_row.payload_json as payload
     from app.outbox_events as event_row
     where event_row.event_type = $1::text
       and event_row.payload_json ->> 'companyId' = $2::text
     order by event_row.created_at, event_row.id`,
    [buildEventName, input.companyId],
  );
  if (requests.rows.length !== input.itemIds.length) fail();

  const composer = new FakeContextBrainComposer([
    (request) => compositionAnswer(companyBrainCorpusAnswer(request.input)),
  ]);
  const build = createBuildContextBrain(
    new Inngest({ id: "local-context-build-worker", isDev: true }),
    worker,
    composer,
    true,
  );
  const run = (
    name: string,
    data: unknown,
    runId: string,
  ): Promise<{ error?: unknown; result?: unknown }> =>
    new InngestTestEngine({
      function: build,
      steps: sleeps(),
      transformCtx: (ctx) => ({ ...ctx, runId }),
    }).execute({ events: [{ data: data as never, name }] });

  const first = await run(
    buildEventName,
    requests.rows[0]!.payload,
    "integration-build-1",
  );
  const joined = await run(
    buildEventName,
    requests.rows[1]!.payload,
    "integration-build-2",
  );
  const composed = first.result as {
    buildId?: string;
    conflictCount?: number;
    outcome?: string;
  };
  if (
    first.error !== undefined ||
    composed.outcome !== "published" ||
    composed.conflictCount !== 1 ||
    joined.error !== undefined ||
    typeof composed.buildId !== "string" ||
    composer.requests.length !== 1
  )
    fail();
  // The second trigger found the first build already settled, so it queued the next one.
  const secondOutcome = (joined.result as { outcome?: string }).outcome;
  if (secondOutcome !== "unchanged" && secondOutcome !== "published") fail();

  const state = await owner.query<{
    readonly build_status: string;
    readonly call_count: number;
    readonly carried: number;
    readonly conflicts: number;
    readonly facts: number;
    readonly inputs: number;
    readonly path: string;
    readonly research_version: string;
    readonly version_items: number;
    readonly web_items: number;
  }>(
    `select build_row.status as build_status, build_row.call_count,
       build_row.carried_item_count as carried, build_row.conflict_count as conflicts,
       build_row.fact_count as facts, build_row.composition_path as path,
       build_row.research_version_id::text as research_version,
       build_row.web_item_count as web_items,
       (select pg_catalog.count(*)::integer from app.context_brain_build_inputs as input_row
        where input_row.build_id = build_row.id) as inputs,
       version_row.item_count as version_items
     from app.context_brain_builds as build_row
     join app.context_brain_versions as version_row on version_row.id = build_row.version_id
     where build_row.id = $1::uuid`,
    [composed.buildId],
  );
  const row = state.rows[0];
  if (
    row?.build_status !== "published" ||
    row.call_count !== 1 ||
    row.carried !== 0 ||
    row.conflicts !== 1 ||
    row.facts !== 4 ||
    row.inputs !== 4 ||
    row.path !== "single" ||
    row.research_version !== input.researchVersionId ||
    row.version_items !== 6 ||
    row.web_items !== 5
  )
    fail();

  const items = await owner.query<{
    readonly evidence_kinds: string[];
    readonly quote: string | null;
    readonly section_key: string;
    readonly text: string;
  }>(
    `select item_row.section_key, item_row.text,
       (select pg_catalog.array_agg(evidence_row.kind order by evidence_row.position)
        from app.context_brain_item_evidence as evidence_row where evidence_row.item_id = item_row.id) as evidence_kinds,
       (select evidence_row.quote from app.context_brain_item_evidence as evidence_row
        where evidence_row.item_id = item_row.id and evidence_row.kind = 'context_segment' limit 1) as quote
     from app.context_brains as brain_row
     join app.context_brain_items as item_row on item_row.version_id = brain_row.current_version_id
     where brain_row.company_id = $1::uuid and brain_row.role_id is null
     order by item_row.section_key, item_row.position`,
    [input.companyId],
  );
  const byText = new Map(items.rows.map((entry) => [entry.text, entry]));
  const fundingRow = byText.get(funding.facts[0]!.statement);
  if (
    fundingRow === undefined ||
    fundingRow.quote !== funding.facts[0]!.quote ||
    fundingRow.evidence_kinds.join() !== "context_segment" ||
    byText.has("Northwind raised a Series B in 2025.") ||
    !byText.has("Northwind employs about forty people.") ||
    byText.has("Northwind employs about two hundred people.") ||
    byText
      .get("Northwind competes with Contoso Freight.")
      ?.evidence_kinds.join() !== "web_source" ||
    byText
      .get("Northwind tracks carriers in real time.")
      ?.evidence_kinds.join() !== "web_source"
  )
    fail();

  // Nothing changed since the version, so another trigger ends unchanged without a model call.
  const removedId = removedEventId(input);
  await asMigrator(owner, () =>
    outbox(
      owner,
      input,
      removedId,
      removedEventName,
      input.itemIds[0]!,
      input.itemIds[0]!,
    ),
  );
  const again = await run(
    removedEventName,
    {
      candidacyId: null,
      causationId: null,
      companyId: input.companyId,
      correlationId: input.correlationId,
      outboxEventId: removedId,
      recordId: input.itemIds[0],
      roleId: null,
      schemaVersion: 1,
    },
    "integration-build-3",
  );
  if (
    again.error !== undefined ||
    (again.result as { outcome?: string }).outcome !== "unchanged" ||
    composer.requests.length !== 1
  )
    fail();

  // The current app's Company Brain tables were only read.
  if ((await researchFingerprint(owner, input)) !== before) fail();
}

export async function removeBuildFixture(
  owner: Client,
  input: BuildFixture,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    const company = [input.companyId];
    await owner.query(
      `delete from app.ai_runs where input_manifest_json ->> 'buildId' in
         (select id::text from app.context_brain_builds where company_id = $1::uuid)
       or input_manifest_json ->> 'extractionId' in
         (select id::text from app.context_item_extractions where company_id = $1::uuid)`,
      company,
    );
    for (const statement of [
      "delete from app.context_brain_build_inputs where company_id = $1::uuid",
      "delete from app.context_brain_builds where company_id = $1::uuid",
      "delete from app.context_brain_composition_daily_counters where company_id = $1::uuid",
      "delete from app.context_brain_item_evidence where company_id = $1::uuid",
      "delete from app.context_brain_items where company_id = $1::uuid",
      "delete from app.context_brain_sections where company_id = $1::uuid",
      "update app.context_brains set current_version_id = null where company_id = $1::uuid",
      "delete from app.context_brain_versions where company_id = $1::uuid",
      "delete from app.context_brains where company_id = $1::uuid",
      "delete from app.context_fact_quotes where company_id = $1::uuid",
      "delete from app.context_facts where company_id = $1::uuid",
      "delete from app.context_item_extraction_windows where company_id = $1::uuid",
      `delete from app.job_runs where subject_type = 'context_item_extraction' and subject_id in
         (select id from app.context_item_extractions where company_id = $1::uuid)`,
      "delete from app.context_item_extractions where company_id = $1::uuid",
      `delete from app.context_item_segments where item_id in
         (select id from app.context_items where company_id = $1::uuid)`,
      "delete from app.context_items where company_id = $1::uuid",
      `delete from app.outbox_events where payload_json ->> 'companyId' = $1::text`,
      `delete from app.company_brain_sources where company_brain_version_id in
         (select version_row.id from app.company_brain_versions as version_row
          join app.company_brains as brain_row on brain_row.id = version_row.company_brain_id
          where brain_row.company_id = $1::uuid)`,
      `delete from app.company_brain_items where company_brain_version_id in
         (select version_row.id from app.company_brain_versions as version_row
          join app.company_brains as brain_row on brain_row.id = version_row.company_brain_id
          where brain_row.company_id = $1::uuid)`,
      "update app.company_brains set current_version_id = null where company_id = $1::uuid",
      `delete from app.company_brain_versions where company_brain_id in
         (select id from app.company_brains where company_id = $1::uuid)`,
      "delete from app.company_brains where company_id = $1::uuid",
      "delete from app.companies where id = $1::uuid",
    ])
      await owner.query(statement, company);
    await owner.query("delete from app.members where id = $1::uuid", [
      input.memberId,
    ]);
    await owner.query("reset role");
    await owner.query("delete from auth.users where id = $1::uuid", [
      input.authUserId,
    ]);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

export async function verifyContextBrainBuildIntegration(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) {
    reportWorkflowRuntimeChildFailure("prepare");
    fail();
  }
  const input = buildFixture();
  const owner = new Client({
    application_name: "provena_context_brain_build_integration_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  let worker: Database | undefined;
  let connected = false;
  let inserted = false;
  let failed = false;
  let stage: WorkflowRuntimeChildStage = "topology";
  const cleanupFailed = (caught?: unknown): void => {
    reportWorkflowRuntimeChildFailure("cleanup", caught);
    failed = true;
  };
  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") fail();
    stage = "fixture";
    await owner.connect();
    connected = true;
    worker = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
    await insertBuildFixture(owner, input);
    inserted = true;
    stage = "exercise";
    await exerciseBuild(owner, worker, input);
  } catch (caught) {
    reportWorkflowRuntimeChildFailure(stage, caught);
    failed = true;
  } finally {
    if (worker !== undefined) await worker.close().catch(cleanupFailed);
    if (connected && inserted)
      await removeBuildFixture(owner, input).catch(cleanupFailed);
    if (connected) await owner.end().catch(cleanupFailed);
    if (!prepared.session.dispose()) cleanupFailed();
  }
  if (failed) fail();
}
