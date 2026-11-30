import { companyBrainSections } from "@provena/domain";

import { randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

const fixtureFailureMessage = "Synthetic Company Brain fixture failed.";

export type CompanyBrainFixtureState =
  | "dead_lettered"
  | "empty"
  | "failed"
  | "full"
  | "legacy"
  | "machine"
  | "nine"
  | "partial"
  | "pending"
  | "processing"
  | "retrying"
  | "rootless";

export type CompanyBrainFixture = Readonly<{
  companyName: string;
  slug: string;
}>;

const sections = Object.freeze([
  "what_they_do",
  "stage_and_funding",
  "competitor",
  "talent_source",
  "selling_point",
]);

function coverageFor(state: "empty" | "full" | "machine" | "nine" | "partial") {
  const currentSections = state === "nine" ? companyBrainSections : sections;
  return Object.fromEntries(
    currentSections.map((section, index) => [
      section,
      {
        coverage:
          state === "full" ||
          state === "machine" ||
          state === "nine" ||
          (state === "partial" && index < 2)
            ? "supported"
            : "unknown",
        human_edit_reason:
          state === "machine" || state === "nine"
            ? null
            : "Synthetic browser fixture",
        provenance:
          state === "machine" || state === "nine"
            ? "ai_researched"
            : "cpl_edited",
        researched_at:
          state === "machine" || state === "nine"
            ? "2026-09-01T00:00:00Z"
            : null,
      },
    ]),
  );
}

export async function insertCompanyBrainFixtureVersion(
  owner: Client,
  input: Readonly<{
    brainId: string;
    memberId: string;
    state: "empty" | "full" | "legacy" | "machine" | "nine" | "partial";
  }>,
) {
  const versionId = randomUUID();
  if (input.state === "legacy") {
    await owner.query(
      `insert into app.company_brain_versions (
         id, company_brain_id, version_number, source, schema_version,
         content_checksum, section_coverage_json
       ) values (
         $1::uuid, $2::uuid, 1, 'import', 1, $3::text, $4::jsonb
       )`,
      [
        versionId,
        input.brainId,
        "a".repeat(64),
        JSON.stringify(
          Object.fromEntries(sections.map((section) => [section, true])),
        ),
      ],
    );
    for (const section of sections) {
      await owner.query(
        `insert into app.company_brain_items (
           id, company_brain_version_id, section, display_text, ordinal
         ) values ($1::uuid, $2::uuid, $3::text, $4::text, 0)`,
        [randomUUID(), versionId, section, `Persisted legacy ${section}`],
      );
    }
  } else {
    await owner.query(
      `insert into app.company_brain_versions (
         id, company_brain_id, version_number, source, schema_version,
         content_checksum, section_coverage_json, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 1, 'human_edit', $6::integer, $3::text, $4::jsonb,
         $5::uuid
       )`,
      [
        versionId,
        input.brainId,
        "b".repeat(64),
        JSON.stringify(coverageFor(input.state)),
        input.memberId,
        input.state === "nine" ? 3 : 2,
      ],
    );
    const currentSections =
      input.state === "nine" ? companyBrainSections : sections;
    for (const [index, section] of currentSections.entries()) {
      if (
        input.state === "empty" ||
        (input.state === "partial" && index >= 2)
      ) {
        continue;
      }
      await owner.query(
        `insert into app.company_brain_items (
           id, company_brain_version_id, section, display_text, ordinal,
           stable_key, origin_kind, created_by_member_id
         ) values (
           $1::uuid, $2::uuid, $3::text, $4::text, 0, $5::text,
           $6::text, $7::uuid
         )`,
        [
          randomUUID(),
          versionId,
          section,
          `Persisted ${input.state} ${section}`,
          `${section}:browser`,
          input.state === "machine" || input.state === "nine"
            ? "web_researched"
            : "human_authored",
          input.state === "machine" || input.state === "nine"
            ? null
            : input.memberId,
        ],
      );
      if (input.state === "machine" || input.state === "nine") {
        const item = await owner.query<{ id: string }>(
          `select id::text from app.company_brain_items
           where company_brain_version_id = $1::uuid and section = $2::text`,
          [versionId, section],
        );
        await owner.query(
          `insert into app.company_brain_sources (
             company_brain_version_id, company_brain_item_id, url, title,
             publisher, retrieved_at, content_checksum
           ) values ($1::uuid, $2::uuid, $3::text, $4::text, 'example.com',
             '2026-09-01T00:00:00Z', $5::text)`,
          [
            versionId,
            item.rows[0]?.id,
            `https://example.com/${section}`,
            `Source ${section}`,
            "d".repeat(64),
          ],
        );
      }
    }
  }

  await owner.query(
    `update app.company_brains
     set current_version_id = $1::uuid, lock_version = 1,
       updated_at = pg_catalog.transaction_timestamp()
     where id = $2::uuid`,
    [versionId, input.brainId],
  );
}

async function insertJob(
  owner: Client,
  input: Readonly<{
    brainId: string;
    companyId: string;
    state: "dead_lettered" | "failed" | "pending" | "processing" | "retrying";
  }>,
) {
  const jobId = randomUUID();
  const outboxEventId = randomUUID();
  const correlationId = randomUUID();
  const terminal = input.state === "failed" || input.state === "dead_lettered";
  const processing = input.state === "processing" || input.state === "retrying";
  const status = input.state === "retrying" ? "processing" : input.state;
  const leaseInterval = input.state === "retrying" ? "-5 minutes" : "5 minutes";
  const errorCode =
    input.state === "dead_lettered"
      ? "automatic_retries_exhausted"
      : input.state === "failed"
        ? "provider_refused"
        : null;

  await owner.query(
    `insert into app.outbox_events (
       id, aggregate_type, aggregate_id, event_type, payload_json,
       payload_schema_version, idempotency_key, correlation_id, status,
       published_at
     ) values (
       $1::uuid, 'company_brain', $2::uuid,
       'provena/company-brain.generate.requested.v1', $3::jsonb, 1,
       $4::text, $5::uuid, 'succeeded'::app.work_status,
       pg_catalog.transaction_timestamp()
     )`,
    [
      outboxEventId,
      input.brainId,
      JSON.stringify({
        candidacyId: null,
        causationId: null,
        companyId: input.companyId,
        correlationId,
        outboxEventId,
        recordId: jobId,
        roleId: null,
        schemaVersion: 1,
      }),
      `company-brain-browser-outbox:${input.companyId}:${input.state}`,
      correlationId,
    ],
  );

  await owner.query(
    `insert into app.job_runs (
       id, job_type, workload_lane, subject_type, subject_id, status,
       attempt_number, idempotency_key, input_json, started_at, completed_at,
       heartbeat_at, error_code, correlation_id, claim_token,
       lease_expires_at, execution_attempt_count, trigger_kind,
       workflow_outbox_event_id
     ) values (
       $1::uuid, 'generate-company-brain-v1', 'bulk', 'company_brain',
       $2::uuid, $3::app.work_status, 1, $4::text, $5::jsonb,
       case when $6::boolean then pg_catalog.transaction_timestamp() else null end,
       case when $7::boolean then pg_catalog.transaction_timestamp() else null end,
       case when $6::boolean then pg_catalog.transaction_timestamp() else null end,
       $8::text, $9::uuid,
       case when $6::boolean then $10::uuid else null end,
       case when $6::boolean then pg_catalog.transaction_timestamp()
         + $11::interval else null end,
       case when $6::boolean or $7::boolean then 1 else 0 end,
       'initial', $12::uuid
     )`,
    [
      jobId,
      input.brainId,
      status,
      `company-brain-browser:${input.companyId}:${input.state}`,
      JSON.stringify({
        companyBrainId: input.brainId,
        companyId: input.companyId,
      }),
      processing,
      terminal,
      errorCode,
      correlationId,
      randomUUID(),
      leaseInterval,
      outboxEventId,
    ],
  );
}

export async function createCompanyBrainFixture(
  memberId: string,
  state: CompanyBrainFixtureState,
  options?: Readonly<{ namePrefix: string }>,
): Promise<CompanyBrainFixture> {
  const suffix = randomUUID().slice(0, 8);
  const companyId = randomUUID();
  const companyName = `${options?.namePrefix ?? `Brain ${state}`} ${suffix}`;
  const slug = `brain-${state.replaceAll("_", "-")}-${suffix}`;
  const owner = new Client({
    application_name: "provena_e2e_company_brain",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });

  try {
    await owner.connect();
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.companies (id, name, slug, time_zone, created_by_member_id)
       values ($1::uuid, $2::text, $3::text, 'America/New_York', $4::uuid)`,
      [companyId, companyName, slug, memberId],
    );

    if (state !== "rootless") {
      const brainId = randomUUID();
      await owner.query(
        `insert into app.company_brains (id, company_id)
         values ($1::uuid, $2::uuid)`,
        [brainId, companyId],
      );
      if (
        state === "empty" ||
        state === "full" ||
        state === "legacy" ||
        state === "machine" ||
        state === "nine" ||
        state === "partial"
      ) {
        await insertCompanyBrainFixtureVersion(owner, {
          brainId,
          memberId,
          state,
        });
      } else {
        await insertJob(owner, {
          brainId,
          companyId,
          state,
        });
      }
    }
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new Error(fixtureFailureMessage, { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }

  return Object.freeze({ companyName, slug });
}
