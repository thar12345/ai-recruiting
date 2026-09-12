import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

import {
  assessStrategyExecutionReadiness,
  checkStrategyIndexedValues,
  crustContactCapabilityFields,
  crustKnownResponseFields,
  crustSearchCapabilityFields,
  estimateStrategyPoolSize,
  loadSourcingRunProgress,
  loadSourcingRunRetryQuote,
  normalizeProfessionalSearchReceiptRows,
  prepareSourcingRunRequest,
  projectCrustCapabilityDiscoveryObservation,
  reconcileSourcingRun,
  resolveCompanyCohort,
  retrySourcingRunMissing,
  type CompanyCohortSearchPort,
  type PreparedSourcingRunIntent,
} from "@provena/application";
import { FakeCrustCapabilityDiscovery } from "@provena/testkit/crust-capability-discovery-fake";
import { Client } from "pg";

import {
  createSourcingRunRepository,
  type SourcingRunQueryExecutor,
} from "../../packages/database/src/sourcing-run-repository.js";
import { createStrategyIndexedPreflightRepository } from "../../packages/database/src/strategy-indexed-preflight-repository.js";
import { createSourcingBatchRepository } from "../../packages/database/src/sourcing-batch-repository.js";
import { createSourcingRunRoutesRepository } from "../../packages/database/src/sourcing-run-routes-repository.js";
import { createSourcingSearchRepository } from "../../packages/database/src/sourcing-search-repository.js";
import { createCompanyCohortRepository } from "../../packages/database/src/company-cohort-repository.js";
import { createStrategyPoolProbeRepository } from "../../packages/database/src/strategy-pool-probe-repository.js";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";
import { localWebDatabaseUrl, localWorkerDatabaseUrl } from "./environment.js";
import { describeCaughtDiagnostic } from "./cleanup-diagnostics.js";
import {
  formatSourcingSurfaceFailure,
  type SourcingSurfaceStage,
  verifySourcingSurfaceConcurrency,
} from "./verify-sourcing-surface-concurrency.js";

const failureMessage = "Local Sourcing Run concurrency verification failed.";
const sharedLocalDatabasePort = "54322";
const sourceText = "Built distributed systems as an Engineer.";
const filters = Object.freeze({
  hardConstraints: Object.freeze([]),
  root: Object.freeze({
    children: Object.freeze([
      Object.freeze({
        id: "current_employment",
        kind: "same_employment",
        predicate: Object.freeze({
          children: Object.freeze([
            Object.freeze({
              field: "current_role_description",
              id: "role_description",
              kind: "text",
              match: "phrase",
              polarity: "include",
              value: "distributed systems",
            }),
            Object.freeze({
              field: "current_title",
              id: "current_title",
              kind: "set",
              polarity: "include",
              values: Object.freeze(["Engineer"]),
            }),
          ]),
          id: "current_predicate",
          kind: "all",
        }),
        scope: "current",
      }),
    ]),
    id: "root",
    kind: "all",
  }),
  schemaVersion: 3,
});
/** The same Strategy split into two named retrieval routes. */
const routedFilters = Object.freeze({
  hardConstraints: Object.freeze([]),
  root: Object.freeze({
    children: Object.freeze([
      filters.root.children[0],
      Object.freeze({
        field: "recently_changed_jobs",
        id: "recent_mover",
        kind: "boolean",
        value: true,
      }),
    ]),
    id: "root",
    kind: "any",
  }),
  routes: Object.freeze([
    Object.freeze({
      childId: "current_employment",
      intent: "Distributed systems engineers",
      kind: "filtered",
      share: 60,
      sort: "profile_updated",
    }),
    Object.freeze({
      childId: "recent_mover",
      intent: "Recent job changers",
      kind: "filtered",
      share: 40,
      sort: "role_started",
    }),
  ]),
  schemaVersion: 3,
});
/** The routed Strategy whose second route resolves a company cohort first. */
const cohortFilters = Object.freeze({
  ...routedFilters,
  routes: Object.freeze([
    routedFilters.routes[0],
    Object.freeze({
      childId: "recent_mover",
      companyQuery: Object.freeze({
        acquisitionStatus: null,
        companyDomains: Object.freeze(["synthetic-competitor.example"]),
        companyLimit: 2,
        companyNames: Object.freeze([]),
        headcountGrowth: null,
        headcountTotal: null,
        industries: Object.freeze([]),
        lastFundraiseBeforeMonths: null,
      }),
      employment: "recently_left",
      intent: "Recently left a competitor",
      kind: "company_cohort",
      leftWithinMonths: 12,
      share: 40,
      sort: "role_started",
    }),
  ]),
});
type FixtureFilters =
  typeof filters | typeof routedFilters | typeof cohortFilters;

function filterLeafIds(node: unknown): string[] {
  if (typeof node !== "object" || node === null) return [];
  const value = node as Record<string, unknown>;
  if (typeof value.field === "string" && typeof value.id === "string")
    return [value.id];
  return [
    value.root,
    value.predicate,
    ...(Array.isArray(value.children) ? value.children : []),
  ].flatMap(filterLeafIds);
}
const criteria = Object.freeze({
  items: Object.freeze([
    Object.freeze({
      description: "Has relevant distributed-systems experience.",
      effect: "positive",
      hardConstraintFilterIds: Object.freeze([]),
      id: "relevant_experience",
      label: "Relevant experience",
      magnitude: 3,
      ordinal: 0,
      weightLabel: "high",
    }),
  ]),
  schemaVersion: 1,
});
const companyManifest = Object.freeze({
  competitor: companySection("unknown"),
  selling_point: companySection("unknown"),
  stage_and_funding: companySection("unknown"),
  talent_source: companySection("supported"),
  what_they_do: companySection("unknown"),
});
const roleCoverage = Object.freeze({
  anti_pattern: "not_covered",
  location_rule: "not_covered",
  must_have: "covered",
  nice_to_have: "not_covered",
  salary_band: "not_covered",
  selling_point: "not_covered",
  seniority: "not_covered",
  target_background: "not_covered",
  target_company: "not_covered",
});

interface FixtureIds {
  readonly activationCorrelationId: string;
  readonly activationIdempotencyKey: string;
  readonly approvalCorrelationId: string;
  readonly approvalIdempotencyKey: string;
  readonly authUserId: string;
  readonly companyBrainId: string;
  readonly companyBrainItemId: string;
  readonly companyBrainVersionId: string;
  readonly companyId: string;
  readonly connectionId: string;
  readonly generationCorrelationId: string;
  readonly generationExecutionClaimToken: string;
  readonly generationRequestIdempotencyKey: string;
  readonly loserCorrelationId: string;
  readonly loserIdempotencyKey: string;
  readonly memberId: string;
  readonly roleBrainApprovalId: string;
  readonly roleBrainId: string;
  readonly roleBrainItemId: string;
  readonly roleBrainVersionId: string;
  readonly roleId: string;
  readonly staleCorrelationId: string;
  readonly staleIdempotencyKey: string;
  readonly startCorrelationId: string;
  readonly startIdempotencyKey: string;
  readonly strategyId: string;
  readonly strategyVersionId: string;
}

interface Fixture {
  readonly ids: FixtureIds;
}

interface PersistedEvidence {
  readonly active_count: number;
  readonly audit_count: number;
  readonly idempotency_count: number;
  readonly job_count: number;
  readonly outbox_count: number;
  readonly run_count: number;
}

interface VerificationTarget {
  readonly databaseUrl: string;
  readonly dispose: () => boolean;
  readonly runtimeDatabaseUrl: string;
  readonly switchRuntimeRole: boolean;
  readonly verify: () => Promise<boolean>;
  readonly workerDatabaseUrl: string;
}

function companySection(coverage: "supported" | "unknown") {
  return Object.freeze({
    coverage,
    human_edit_reason: "Synthetic local concurrency fixture.",
    provenance: "cpl_edited",
    researched_at: null,
  });
}

function fail(): never {
  throw new Error(failureMessage);
}

function ids(): FixtureIds {
  return {
    activationCorrelationId: randomUUID(),
    activationIdempotencyKey: randomUUID(),
    approvalCorrelationId: randomUUID(),
    approvalIdempotencyKey: randomUUID(),
    authUserId: randomUUID(),
    companyBrainId: randomUUID(),
    companyBrainItemId: randomUUID(),
    companyBrainVersionId: randomUUID(),
    companyId: randomUUID(),
    connectionId: randomUUID(),
    generationCorrelationId: randomUUID(),
    generationExecutionClaimToken: randomUUID(),
    generationRequestIdempotencyKey: randomUUID(),
    loserCorrelationId: randomUUID(),
    loserIdempotencyKey: randomUUID(),
    memberId: randomUUID(),
    roleBrainApprovalId: randomUUID(),
    roleBrainId: randomUUID(),
    roleBrainItemId: randomUUID(),
    roleBrainVersionId: randomUUID(),
    roleId: randomUUID(),
    staleCorrelationId: randomUUID(),
    staleIdempotencyKey: randomUUID(),
    startCorrelationId: randomUUID(),
    startIdempotencyKey: randomUUID(),
    strategyId: randomUUID(),
    strategyVersionId: randomUUID(),
  };
}

function ownerClient(databaseUrl: string, applicationName: string): Client {
  return new Client({
    application_name: applicationName,
    connectionString: databaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
}

function queryExecutor(client: Client): SourcingRunQueryExecutor {
  return async (query, ...values) => {
    let text = query[0] ?? "";
    for (let index = 0; index < values.length; index += 1) {
      text += `$${index + 1}${query[index + 1] ?? ""}`;
    }
    return (await client.query(text, [...values])).rows;
  };
}

function parseIsolatedUrl(value: string): string | null {
  try {
    const parsed = new URL(value);
    if (
      !["postgres:", "postgresql:"].includes(parsed.protocol) ||
      !["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname) ||
      parsed.port === "" ||
      parsed.port === sharedLocalDatabasePort
    ) {
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

async function verificationTarget(
  arguments_: readonly string[],
): Promise<VerificationTarget | null> {
  if (arguments_.length === 0) {
    const prepared = prepareLocalSupabaseSession();
    if (!("session" in prepared)) return null;
    return {
      databaseUrl: resolveLocalDatabaseConnectionUrl(),
      dispose: prepared.session.dispose,
      runtimeDatabaseUrl: localWebDatabaseUrl,
      switchRuntimeRole: false,
      workerDatabaseUrl: localWorkerDatabaseUrl,
      verify: async () => {
        const topology = await verifyLocalSupabaseTopology(
          prepared.session.runtime,
        );
        return "state" in topology && topology.state === "ready";
      },
    };
  }
  if (
    arguments_.length !== 1 ||
    !arguments_[0]?.startsWith("--database-url=")
  ) {
    return null;
  }
  const databaseUrl = parseIsolatedUrl(arguments_[0].slice(15));
  return databaseUrl === null
    ? null
    : {
        databaseUrl,
        dispose: () => true,
        runtimeDatabaseUrl: databaseUrl,
        switchRuntimeRole: true,
        workerDatabaseUrl: databaseUrl,
        verify: async () => true,
      };
}

async function capabilityObservation() {
  const fake = new FakeCrustCapabilityDiscovery();
  fake.respondWith("permissions", {
    body: {
      api_version: "2025-11-01",
      endpoints: [
        {
          effective_rate_limit_rpm: 30,
          fields: {
            disabled: [],
            enabled: crustSearchCapabilityFields.map((field) =>
              field === "professional_network.profile_picture_permalink"
                ? "basic_profile.profile_picture_permalink"
                : field,
            ),
          },
          path: "/person/search",
          status: "enabled",
        },
        {
          effective_rate_limit_rpm: 15,
          fields: { disabled: [], enabled: [...crustKnownResponseFields] },
          path: "/person/enrich",
          status: "enabled",
        },
        {
          effective_rate_limit_rpm: 10,
          fields: { disabled: [], enabled: [...crustContactCapabilityFields] },
          path: "/person/contact/enrich",
          status: "enabled",
        },
      ],
      token_limit_rpm: 120,
    },
    kind: "response",
    status: 200,
  });
  fake.respondWith("credits", {
    body: { account: { credits: 100 } },
    kind: "response",
    status: 200,
  });
  const now = new Date();
  const observation = projectCrustCapabilityDiscoveryObservation(
    await fake.discover({
      correlationId: randomUUID(),
      deadline: new Date(now.valueOf() + 10_000),
      tokenLimitRpm: null,
    }),
    now.toISOString(),
  );
  if (
    observation === null ||
    observation.searchAdmissionProof === null ||
    observation.profileAdmissionProof === null ||
    observation.contactObservation.admissionProof === null
  ) {
    fail();
  }
  return observation;
}

async function createFixture(
  owner: Client,
  fixtureIds: FixtureIds,
  strategyFilters: FixtureFilters = filters,
): Promise<Fixture> {
  const observation = await capabilityObservation();
  let fixtureStage = "base rows";
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users(id) values($1::uuid)", [
      fixtureIds.authUserId,
    ]);
    await owner.query("set local role provena_migrator");
    // Restore the shared gate exactly so this fixture cannot contaminate the
    // enrichment lane that follows it in check:foundation.
    await owner.query(
      `create temporary table sourcing_concurrency_token_gate_snapshot
         on commit preserve rows as select * from app.crust_token_rate_gate`,
    );
    await owner.query(
      `insert into app.members(id,auth_user_id,email,display_name,status)
       values($1::uuid,$2::uuid,$3::extensions.citext,
         'Sourcing Run Concurrency Reviewer','active')`,
      [
        fixtureIds.memberId,
        fixtureIds.authUserId,
        `sourcing-run-${fixtureIds.memberId}@example.invalid`,
      ],
    );
    await owner.query(
      `insert into app.companies(
         id,name,slug,status,time_zone,created_by_member_id
       ) values(
         $1::uuid,'Sourcing Run Concurrency Company',$2::extensions.citext,
         'active','UTC',$3::uuid
       )`,
      [
        fixtureIds.companyId,
        `sourcing-run-${fixtureIds.companyId}`,
        fixtureIds.memberId,
      ],
    );
    await owner.query(
      `insert into app.roles(
         id,company_id,title,status,time_zone,created_by_member_id
       ) values(
         $1::uuid,$2::uuid,'Sourcing Run Concurrency Engineer','draft',
         'UTC',$3::uuid
       )`,
      [fixtureIds.roleId, fixtureIds.companyId, fixtureIds.memberId],
    );
    await owner.query(
      `insert into app.strategies(id,role_id,company_id)
       values($1::uuid,$2::uuid,$3::uuid)`,
      [fixtureIds.strategyId, fixtureIds.roleId, fixtureIds.companyId],
    );
    await owner.query(
      `insert into app.role_brains(id,role_id) values($1::uuid,$2::uuid)`,
      [fixtureIds.roleBrainId, fixtureIds.roleId],
    );
    await owner.query(
      `insert into app.role_brain_versions(
         id,role_brain_id,version_number,source,schema_version,
         content_checksum,section_coverage_json,created_by_member_id
       ) values(
         $1::uuid,$2::uuid,1,'human_edit',1,pg_catalog.repeat('a',64),
         $3::jsonb,$4::uuid
       )`,
      [
        fixtureIds.roleBrainVersionId,
        fixtureIds.roleBrainId,
        JSON.stringify(roleCoverage),
        fixtureIds.memberId,
      ],
    );
    await owner.query(
      `insert into app.role_brain_items(
         id,role_brain_version_id,stable_key,section,display_text,ordinal,
         origin_kind,created_by_member_id,evidence_exemption_reason
       ) values(
         $1::uuid,$2::uuid,'must_have:synthetic','must_have',$3::text,0,
         'human_authored',$4::uuid,'Synthetic concurrency evidence.'
       )`,
      [
        fixtureIds.roleBrainItemId,
        fixtureIds.roleBrainVersionId,
        sourceText,
        fixtureIds.memberId,
      ],
    );
    await owner.query(
      `insert into app.role_brain_approvals(
         id,role_brain_version_id,approved_by_member_id,approved_at
       ) values($1::uuid,$2::uuid,$3::uuid,pg_catalog.transaction_timestamp())`,
      [
        fixtureIds.roleBrainApprovalId,
        fixtureIds.roleBrainVersionId,
        fixtureIds.memberId,
      ],
    );
    await owner.query(
      `update app.role_brains
       set current_version_id=$2::uuid,latest_approved_version_id=$2::uuid,
         lock_version=lock_version+1,updated_at=pg_catalog.transaction_timestamp()
       where id=$1::uuid`,
      [fixtureIds.roleBrainId, fixtureIds.roleBrainVersionId],
    );
    await owner.query(
      `insert into app.company_brains(id,company_id) values($1::uuid,$2::uuid)`,
      [fixtureIds.companyBrainId, fixtureIds.companyId],
    );
    await owner.query(
      `insert into app.company_brain_versions(
         id,company_brain_id,version_number,source,schema_version,
         content_checksum,section_coverage_json,created_by_member_id
       ) values(
         $1::uuid,$2::uuid,1,'human_edit',2,pg_catalog.repeat('b',64),
         $3::jsonb,$4::uuid
       )`,
      [
        fixtureIds.companyBrainVersionId,
        fixtureIds.companyBrainId,
        JSON.stringify(companyManifest),
        fixtureIds.memberId,
      ],
    );
    await owner.query(
      `insert into app.company_brain_items(
         id,company_brain_version_id,section,display_text,ordinal,stable_key,
         origin_kind,created_by_member_id
       ) values(
         $1::uuid,$2::uuid,'talent_source',
         'Operators from early-stage software companies.',0,
         'talent_source:synthetic','human_authored',$3::uuid
       )`,
      [
        fixtureIds.companyBrainItemId,
        fixtureIds.companyBrainVersionId,
        fixtureIds.memberId,
      ],
    );
    await owner.query(
      `update app.company_brains
       set current_version_id=$2::uuid,lock_version=lock_version+1,
         updated_at=pg_catalog.transaction_timestamp()
       where id=$1::uuid`,
      [fixtureIds.companyBrainId, fixtureIds.companyBrainVersionId],
    );
    fixtureStage = "capability row";
    await owner.query(
      `insert into app.provider_connections(
         id,provider,scope_type,scope_key,display_name,status,connected_at,
         last_health_check_at,last_error_code,config_json,capabilities_json,
         created_by_member_id
       ) values(
         $1::uuid,'crust','global','global','Synthetic sourcing concurrency',
         $2::app.connection_status,$3::timestamptz,$3::timestamptz,$4::text,
         $5::jsonb,'{}'::jsonb,$6::uuid
       )`,
      [
        fixtureIds.connectionId,
        observation.accountObservation.globalStatus,
        observation.accountObservation.observedAt,
        observation.accountObservation.globalErrorCode,
        JSON.stringify({
          contactEnrichmentAdmissionV1:
            observation.contactObservation.admissionProof,
          contactEnrichmentObservationV1: observation.contactObservation,
          crustAccountObservationV1: observation.accountObservation,
          sourcingProfileAdmissionV1: observation.profileAdmissionProof,
          sourcingSearchAdmissionV1: observation.searchAdmissionProof,
        }),
        fixtureIds.memberId,
      ],
    );
    fixtureStage = "activate V9 prompt";
    await owner.query(
      `update app.ai_prompt_versions
       set retired_at=pg_catalog.transaction_timestamp()
       where id='a4000000-0000-4000-8000-00000000000a'::uuid
         and capability='strategy_generation'
         and activated_at is not null and retired_at is null`,
    );
    // The routed pass follows the first fixture, which leaves V9 active.
    await owner.query(
      `update app.ai_prompt_versions
       set activated_at=pg_catalog.transaction_timestamp()
       where id='a4000000-0000-4000-8000-00000000000f'::uuid
         and capability='strategy_generation'
         and version_number=9 and activated_at is null and retired_at is null`,
    );
    const activatedPrompt = await owner.query<{ readonly id: string }>(
      `select id::text from app.ai_prompt_versions
       where id='a4000000-0000-4000-8000-00000000000f'::uuid
         and activated_at is not null and retired_at is null`,
    );
    if (activatedPrompt.rows.length !== 1) fail();
    const scoringPrompt = await owner.query(`update app.ai_prompt_versions
      set activated_at=pg_catalog.transaction_timestamp()
      where id='a5080000-0000-4000-8000-000000000001'::uuid
        and activated_at is null and retired_at is null returning id`);
    if (scoringPrompt.rows.length !== 1) fail();

    fixtureStage = "compute generated checksums";
    const sourceResult = await owner.query<{
      readonly source_checksum: string;
    }>("select private.strategy_sha256($1::text) as source_checksum", [
      sourceText,
    ]);
    const sourceChecksum = sourceResult.rows[0]?.source_checksum;
    if (sourceChecksum === undefined) fail();
    const groundingSources = [
      {
        contentChecksum: sourceChecksum,
        sourceKey: "role_source_001",
        sourceKind: "role_brain_item",
      },
    ];
    const grounding = {
      entries: [
        ...filterLeafIds(strategyFilters)
          .sort()
          .map((itemKey) => ({
            block: "filters",
            itemKey,
            sources: groundingSources,
          })),
        {
          block: "criteria",
          itemKey: "relevant_experience",
          sources: groundingSources,
        },
      ],
      schemaVersion: 1,
    };
    const checksumResult = await owner.query<{
      readonly content_checksum: string;
      readonly grounding_checksum: string;
    }>(
      `select private.strategy_content_checksum($1::jsonb,$2::jsonb)
         as content_checksum,
       private.strategy_grounding_checksum($3::jsonb) as grounding_checksum`,
      [
        JSON.stringify(strategyFilters),
        JSON.stringify(criteria),
        JSON.stringify(grounding),
      ],
    );
    const checksums = checksumResult.rows[0];
    if (checksums === undefined) fail();

    fixtureStage = "request generation";
    const requestResult = await owner.query<{
      readonly correlation_id: string | null;
      readonly job_id: string | null;
      readonly outbox_event_id: string | null;
      readonly outcome: string;
    }>(
      `select requested.outcome,requested.job_id::text,
         requested.outbox_event_id::text,requested.correlation_id::text
       from private.request_strategy_generation(
         $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,null::uuid,0,
         $6::uuid,$7::uuid
       ) requested`,
      [
        fixtureIds.memberId,
        fixtureIds.authUserId,
        fixtureIds.roleId,
        fixtureIds.roleBrainVersionId,
        fixtureIds.companyBrainVersionId,
        fixtureIds.generationRequestIdempotencyKey,
        fixtureIds.generationCorrelationId,
      ],
    );
    const request = requestResult.rows[0];
    if (
      request?.outcome !== "created" ||
      request.job_id === null ||
      request.outbox_event_id === null ||
      request.correlation_id !== fixtureIds.generationCorrelationId
    ) {
      fail();
    }
    fixtureStage = "publish generation intent";
    const published = await owner.query<{ readonly id: string }>(
      `update app.outbox_events
       set status='succeeded',published_at=pg_catalog.transaction_timestamp(),
         last_attempt_at=pg_catalog.transaction_timestamp()
       where id=$1::uuid and status='pending'
       returning id::text`,
      [request.outbox_event_id],
    );
    if (published.rows[0]?.id !== request.outbox_event_id) fail();

    fixtureStage = "register generation workflow";
    const workflowRunId = `sourcing-run-concurrency:${request.job_id}`;
    const registered = await owner.query<{ readonly outcome: string }>(
      `select registration.outcome
       from private.register_strategy_workflow_run(
         $1::uuid,$2::uuid,$3::text,$4::uuid
       ) registration`,
      [
        request.job_id,
        request.outbox_event_id,
        workflowRunId,
        fixtureIds.generationCorrelationId,
      ],
    );
    if (registered.rows[0]?.outcome !== "registered") fail();
    fixtureStage = "claim generation";
    const claimResult = await owner.query<{
      readonly ai_run_id: string | null;
      readonly outcome: string;
    }>(
      `select claim.outcome,claim.ai_run_id::text
       from private.claim_strategy_generation(
         $1::uuid,$2::uuid,$3::text,$4::uuid,$5::uuid,120
       ) claim`,
      [
        request.job_id,
        request.outbox_event_id,
        workflowRunId,
        fixtureIds.generationCorrelationId,
        fixtureIds.generationExecutionClaimToken,
      ],
    );
    const claim = claimResult.rows[0];
    if (claim?.outcome !== "claimed" || claim.ai_run_id === null) fail();

    const generatedOutput = {
      content: { criteria, filters: strategyFilters },
      grounding,
      schemaVersion: 1,
    };
    const generatedValidation = await owner.query<{
      readonly content_valid: boolean;
      readonly grounding_valid: boolean;
    }>(
      `select private.strategy_supported_content_is_valid(
         $1::jsonb,$2::jsonb,3,1,
         'crust-person-search-2025-11-01.strategy-filters-v3'
       ) as content_valid,
       private.strategy_grounding_v1_is_valid(
         $3::jsonb,$1::jsonb,$2::jsonb
       ) as grounding_valid`,
      [
        JSON.stringify(strategyFilters),
        JSON.stringify(criteria),
        JSON.stringify(generatedOutput.grounding),
      ],
    );
    if (
      generatedValidation.rows[0]?.content_valid !== true ||
      generatedValidation.rows[0]?.grounding_valid !== true
    ) {
      console.error(
        `Generated fixture validation returned content=${String(generatedValidation.rows[0]?.content_valid)} grounding=${String(generatedValidation.rows[0]?.grounding_valid)}.`,
      );
      fail();
    }
    fixtureStage = "complete generation";
    const completionResult = await owner.query<{
      readonly outcome: string;
      readonly version_id: string | null;
    }>(
      `select completed.outcome,completed.version_id::text
       from private.complete_strategy_generation(
         $1::uuid,$2::uuid,$3::uuid,$4::jsonb,$5::text,$6::text,
         10,20,'reported','sourcing-run-concurrency-response'
       ) completed`,
      [
        request.job_id,
        claim.ai_run_id,
        fixtureIds.generationExecutionClaimToken,
        JSON.stringify(generatedOutput),
        checksums.content_checksum,
        checksums.grounding_checksum,
      ],
    );
    const completion = completionResult.rows[0];
    if (completion?.outcome !== "created" || completion.version_id === null) {
      const completionError = await owner.query<{
        readonly error_code: string | null;
      }>("select error_code from app.ai_runs where id=$1::uuid", [
        claim.ai_run_id,
      ]);
      console.error(
        `Strategy generation completion returned ${completion?.outcome ?? "no row"} (${completionError.rows[0]?.error_code ?? "no error code"}).`,
      );
      fail();
    }

    fixtureStage = "approve generated Strategy";
    const lockResult = await owner.query<{ readonly lock_version: string }>(
      `select lock_version::text from app.strategies where id=$1::uuid`,
      [fixtureIds.strategyId],
    );
    const lockVersion = lockResult.rows[0]?.lock_version;
    if (lockVersion === undefined) fail();
    const approval = await owner.query<{
      readonly outcome: string;
      readonly strategy_version_id: string | null;
    }>(
      `select approved.outcome,approved.strategy_version_id::text
       from private.approve_strategy(
         $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::bigint,
         $7::uuid,$8::uuid
       ) approved`,
      [
        fixtureIds.memberId,
        fixtureIds.authUserId,
        fixtureIds.roleId,
        completion.version_id,
        checksums.content_checksum,
        lockVersion,
        fixtureIds.approvalIdempotencyKey,
        fixtureIds.approvalCorrelationId,
      ],
    );
    if (
      approval.rows[0]?.outcome !== "created" ||
      approval.rows[0]?.strategy_version_id !== completion.version_id
    ) {
      fail();
    }

    fixtureStage = "restore prompt lifecycle";
    await owner.query(
      `alter table app.ai_prompt_versions
         disable trigger ai_prompt_versions_immutable`,
    );
    await owner.query(
      `update app.ai_prompt_versions set activated_at=null,retired_at=null
       where id='a4000000-0000-4000-8000-00000000000b'::uuid`,
    );
    await owner.query(
      `update app.ai_prompt_versions set retired_at=null
       where id='a4000000-0000-4000-8000-00000000000a'::uuid`,
    );
    await owner.query(
      `alter table app.ai_prompt_versions
         enable trigger ai_prompt_versions_immutable`,
    );
    await owner.query("set constraints all immediate");
    await owner.query("commit");
    return {
      ids: { ...fixtureIds, strategyVersionId: completion.version_id },
    };
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    console.error(
      `Sourcing Run fixture setup failed at ${fixtureStage}: ${error instanceof Error ? error.message : "unknown database error"}`,
    );
    throw error;
  }
}

async function removeFixture(owner: Client, fixtureIds: FixtureIds) {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role=replica");
    await owner.query("set local role provena_migrator");
    await owner.query(`update app.ai_prompt_versions set activated_at=null,retired_at=null
      where id='a5080000-0000-4000-8000-000000000001'::uuid`);
    await owner.query(
      `delete from app.idempotency_records where scope=any($1::text[])`,
      [
        [
          `role.activate_sourcing:${fixtureIds.memberId}:${fixtureIds.roleId}`,
          `sourcing.run:${fixtureIds.memberId}:${fixtureIds.roleId}`,
          `strategy.generate:${fixtureIds.memberId}:${fixtureIds.strategyId}`,
          `strategy.approve:${fixtureIds.memberId}:${fixtureIds.strategyId}`,
        ],
      ],
    );
    await owner.query(
      `delete from app.audit_events
       where member_id=$1::uuid
         or (correlation_id=$2::uuid and action='strategy.generation_completed')`,
      [fixtureIds.memberId, fixtureIds.generationCorrelationId],
    );
    await owner.query(
      `create temporary table sourcing_search_cleanup_people
         on commit drop as
       select reference_row.person_id,reference_row.profile_snapshot_id
       from app.sourcing_search_profile_references reference_row
       join app.sourcing_runs run_row
         on run_row.id=reference_row.sourcing_run_id
       where run_row.role_id=$1::uuid`,
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.sourcing_run_retry_items
       where authorization_id in(
         select id from app.sourcing_run_retry_authorizations
         where role_id=$1::uuid
       )`,
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.sourcing_run_retry_authorizations
       where role_id=$1::uuid`,
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.sourcing_run_terminal_actions
       where role_id=$1::uuid`,
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.sourcing_run_completion_revisions
       where role_id=$1::uuid`,
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.sourcing_search_profile_references
       where sourcing_run_id in(
         select id from app.sourcing_runs where role_id=$1::uuid
       )`,
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.sourcing_search_receipt_rows
       where sourcing_run_id in(
         select id from app.sourcing_runs where role_id=$1::uuid
       )`,
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.sourcing_search_quarantines
       where sourcing_run_id in(
         select id from app.sourcing_runs where role_id=$1::uuid
       )`,
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.person_profile_snapshots
       where id in(select profile_snapshot_id from sourcing_search_cleanup_people)`,
    );
    await owner.query(
      `delete from app.person_identity_subjects as subject_row
       using app.person_identifiers as identifier_row
       where identifier_row.person_id in(
         select person_id from sourcing_search_cleanup_people
       )
         and subject_row.kind=identifier_row.kind
         and subject_row.provider_connection_id
           is not distinct from identifier_row.provider_connection_id
         and subject_row.normalized_value=identifier_row.normalized_value`,
    );
    await owner.query(
      `delete from app.person_identifiers
       where person_id in(select person_id from sourcing_search_cleanup_people)`,
    );
    await owner.query(
      `delete from app.people
       where id in(select person_id from sourcing_search_cleanup_people)`,
    );
    await owner.query(
      `delete from app.sourcing_search_receipts
       where sourcing_run_id in(
         select id from app.sourcing_runs where role_id=$1::uuid
       )`,
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.sourcing_search_settlements
       where sourcing_run_id in(
         select id from app.sourcing_runs where role_id=$1::uuid
       )`,
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.sourcing_search_replacement_authorizations
       where sourcing_run_id in(
         select id from app.sourcing_runs where role_id=$1::uuid
       )`,
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.sourcing_run_route_cohorts
       where sourcing_run_id in(
         select id from app.sourcing_runs where role_id=$1::uuid
       )`,
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.idempotency_records
       where scope='provider_effect:crust'
         and idempotency_key in(
           select 'v1|company_cohort|'||attempt_row.id::text
           from app.sourcing_provider_attempts attempt_row
           join app.sourcing_runs run_row
             on run_row.id=attempt_row.sourcing_run_id
           where run_row.role_id=$1::uuid
         )`,
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.idempotency_records
       where scope='provider_effect:crust'
         and idempotency_key in(
           select 'v1|search|'||attempt_row.id::text
           from app.sourcing_provider_attempts attempt_row
           join app.sourcing_runs run_row
             on run_row.id=attempt_row.sourcing_run_id
           where run_row.role_id=$1::uuid
         )`,
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.sourcing_provider_attempts
       where sourcing_run_id in(
         select id from app.sourcing_runs where role_id=$1::uuid
       )`,
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.idempotency_records
       where scope='provider_effect:crust'
         and idempotency_key in(
           select 'v1|strategy_pool_probe|'||attempt_row.id::text
           from app.sourcing_provider_attempts attempt_row
           join app.strategy_pool_probes probe_row
             on probe_row.id=attempt_row.strategy_pool_probe_id
           where probe_row.role_id=$1::uuid
         )`,
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.sourcing_provider_attempts
       where strategy_pool_probe_id in(
         select id from app.strategy_pool_probes where role_id=$1::uuid
       )`,
      [fixtureIds.roleId],
    );
    await owner.query(
      "delete from app.strategy_pool_probes where role_id=$1::uuid",
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.sourcing_endpoint_call_gates
       where endpoint in ('search','company') and permit_id is null`,
    );
    await owner.query(
      `delete from app.sourcing_run_jobs where role_id=$1::uuid`,
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.job_runs where subject_type='sourcing_run'
         and input_json->>'roleId'=$1::text`,
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.outbox_events
       where event_type='provena/sourcing-run.execute.requested.v1'
         and payload_json->>'roleId'=$1::text`,
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.strategy_feedback_review_inputs
       where strategy_feedback_review_id in (
         select id from app.strategy_feedback_reviews where role_id=$1::uuid
       )`,
      [fixtureIds.roleId],
    );
    await owner.query(
      "delete from app.strategy_feedback_reviews where role_id=$1::uuid",
      [fixtureIds.roleId],
    );
    await owner.query(
      `delete from app.sourcing_run_routes
       where sourcing_run_id in(
         select id from app.sourcing_runs where role_id=$1::uuid
       )`,
      [fixtureIds.roleId],
    );
    await owner.query("delete from app.sourcing_runs where role_id=$1::uuid", [
      fixtureIds.roleId,
    ]);
    await owner.query(
      "delete from app.strategy_approvals where strategy_id=$1::uuid",
      [fixtureIds.strategyId],
    );
    await owner.query(
      `delete from app.strategy_content_sources
       where strategy_version_id in (
         select id from app.strategy_versions where strategy_id=$1::uuid
       )`,
      [fixtureIds.strategyId],
    );
    await owner.query(
      `delete from app.strategy_criteria
       where strategy_version_id in (
         select id from app.strategy_versions where strategy_id=$1::uuid
       )`,
      [fixtureIds.strategyId],
    );
    await owner.query(
      "delete from app.strategy_indexed_value_attempts where provider_connection_id=$1::uuid",
      [fixtureIds.connectionId],
    );
    await owner.query(
      "delete from app.strategy_indexed_value_checks where provider_connection_id=$1::uuid",
      [fixtureIds.connectionId],
    );
    await owner.query(
      "delete from app.strategy_versions where strategy_id=$1::uuid",
      [fixtureIds.strategyId],
    );
    await owner.query(
      `delete from app.ai_run_sources
       where ai_run_id in (
         select run_row.id from app.ai_runs run_row
         join app.job_runs job_row on job_row.id=run_row.job_run_id
         where job_row.subject_type='strategy'
           and job_row.subject_id=$1::uuid
       )`,
      [fixtureIds.strategyId],
    );
    await owner.query(
      `delete from app.ai_runs
       where job_run_id in (
         select id from app.job_runs
         where subject_type='strategy' and subject_id=$1::uuid
       )`,
      [fixtureIds.strategyId],
    );
    await owner.query(
      "delete from app.strategy_generation_jobs where strategy_id=$1::uuid",
      [fixtureIds.strategyId],
    );
    await owner.query(
      `delete from app.job_runs
       where subject_type='strategy' and subject_id=$1::uuid`,
      [fixtureIds.strategyId],
    );
    await owner.query(
      `delete from app.outbox_events
       where aggregate_type='strategy' and aggregate_id=$1::uuid`,
      [fixtureIds.strategyId],
    );
    await owner.query(
      `delete from app.strategy_ai_submission_buckets
       where member_id=$1::uuid and role_id=$2::uuid`,
      [fixtureIds.memberId, fixtureIds.roleId],
    );
    await owner.query("delete from app.strategies where id=$1::uuid", [
      fixtureIds.strategyId,
    ]);
    await owner.query(
      "delete from app.role_brain_approvals where id=$1::uuid",
      [fixtureIds.roleBrainApprovalId],
    );
    await owner.query("delete from app.role_brain_items where id=$1::uuid", [
      fixtureIds.roleBrainItemId,
    ]);
    await owner.query("delete from app.role_brain_versions where id=$1::uuid", [
      fixtureIds.roleBrainVersionId,
    ]);
    await owner.query("delete from app.role_brains where id=$1::uuid", [
      fixtureIds.roleBrainId,
    ]);
    await owner.query("delete from app.company_brain_items where id=$1::uuid", [
      fixtureIds.companyBrainItemId,
    ]);
    await owner.query(
      "delete from app.company_brain_versions where id=$1::uuid",
      [fixtureIds.companyBrainVersionId],
    );
    await owner.query("delete from app.company_brains where id=$1::uuid", [
      fixtureIds.companyBrainId,
    ]);
    await owner.query(
      "delete from app.provider_connections where id=$1::uuid",
      [fixtureIds.connectionId],
    );
    await owner.query("delete from app.crust_token_rate_gate");
    await owner.query(
      `insert into app.crust_token_rate_gate
       select * from pg_temp.sourcing_concurrency_token_gate_snapshot`,
    );
    await owner.query("delete from app.roles where id=$1::uuid", [
      fixtureIds.roleId,
    ]);
    await owner.query("delete from app.companies where id=$1::uuid", [
      fixtureIds.companyId,
    ]);
    await owner.query("delete from app.members where id=$1::uuid", [
      fixtureIds.memberId,
    ]);
    await owner.query("reset role");
    await owner.query("set local session_replication_role=origin");
    await owner.query("delete from auth.users where id=$1::uuid", [
      fixtureIds.authUserId,
    ]);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function webTransaction<T>(
  client: Client,
  operation: () => Promise<T>,
  switchRole: boolean,
): Promise<T> {
  await client.query("begin");
  try {
    if (switchRole) await client.query("set local role provena_web");
    const value = await operation();
    await client.query("commit");
    return value;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function workerTransaction<T>(
  client: Client,
  operation: () => Promise<T>,
  switchRole: boolean,
): Promise<T> {
  await client.query("begin");
  try {
    if (switchRole) await client.query("set local role provena_worker");
    const value = await operation();
    await client.query("commit");
    return value;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function migratorTransaction<T>(
  client: Client,
  operation: () => Promise<T>,
): Promise<T> {
  await client.query("begin");
  try {
    await client.query("set local role provena_migrator");
    const value = await operation();
    await client.query("commit");
    return value;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function verifySearchWorkflow(
  owner: Client,
  runtime: Client,
  fixtureIds: FixtureIds,
  run: Readonly<{
    correlationId: string;
    jobRunId: string;
    outboxEventId: string;
    sourcingRunId: string;
  }>,
  switchRole: boolean,
): Promise<void> {
  const repository = createSourcingSearchRepository(queryExecutor(runtime));
  const workflowRunId = `sourcing-search-concurrency:${run.jobRunId}`;
  const published = await migratorTransaction(owner, () =>
    owner.query<{ readonly id: string }>(
      `update app.outbox_events
       set status='succeeded',published_at=pg_catalog.transaction_timestamp(),
         last_attempt_at=pg_catalog.transaction_timestamp()
       where id=$1::uuid and status='pending'
       returning id::text`,
      [run.outboxEventId],
    ),
  );
  if (published.rows[0]?.id !== run.outboxEventId) fail();

  const registration = await workerTransaction(
    runtime,
    () =>
      repository.registerSourcingRunWorkflow({
        correlationId: run.correlationId,
        expectedCompanyId: fixtureIds.companyId,
        expectedRoleId: fixtureIds.roleId,
        outboxEventId: run.outboxEventId,
        sourcingRunId: run.sourcingRunId,
        workflowRunId,
      }),
    switchRole,
  );
  if (registration.outcome !== "registered" || registration.generation !== 1) {
    console.error(
      `Search registration returned ${JSON.stringify(registration)}.`,
    );
    fail();
  }
  const replayedRegistration = await workerTransaction(
    runtime,
    () =>
      repository.registerSourcingRunWorkflow({
        correlationId: run.correlationId,
        expectedCompanyId: fixtureIds.companyId,
        expectedRoleId: fixtureIds.roleId,
        outboxEventId: run.outboxEventId,
        sourcingRunId: run.sourcingRunId,
        workflowRunId,
      }),
    switchRole,
  );
  if (replayedRegistration.outcome !== "replayed") fail();

  const admissionPreflight = await migratorTransaction(owner, () =>
    owner.query<{
      readonly capability_current: boolean;
      readonly correlation_current: boolean;
      readonly exclusion_current: boolean;
      readonly generation_current: boolean;
      readonly request_bytes_current: boolean;
      readonly request_current: boolean;
      readonly request_hash_current: boolean;
      readonly request_shape_current: boolean;
      readonly workflow_registered: boolean;
    }>(
      `select
         detail_row.work_generation=1 as generation_current,
         job_row.correlation_id=$2::uuid as correlation_current,
         job_row.inngest_run_id=$3::text as workflow_registered,
         detail_row.request_hash=private.strategy_sha256(
           private.strategy_canonical_json(pg_catalog.jsonb_build_object(
             'apiVersion',detail_row.api_version,
             'compilerId',detail_row.compiler_id,
             'mappingContractId',detail_row.mapping_contract_id,
             'request',run_row.provider_query_json
           ))
         ) as request_hash_current,
         detail_row.serialized_request_bytes=pg_catalog.octet_length(
           private.strategy_canonical_json(run_row.provider_query_json)
         ) as request_bytes_current,
         private.sourcing_request_v1_is_valid(run_row.provider_query_json)
           as request_shape_current,
         (run_row.provider_query_json->>'limit')::integer=
           run_row.requested_batch_size as request_current,
         detail_row.exclusion_count=pg_catalog.jsonb_array_length(
           coalesce(
             run_row.provider_query_json#>'{post_processing,exclude_profiles}',
             '[]'::jsonb
           )
         ) as exclusion_current,
         detail_row.capability_context_json=
           private.current_strategy_capability_context(
             private.crust_discovery_timestamp(
               detail_row.capability_context_json->'capturedAt'
             )
           ) and detail_row.capability_context_checksum=
             private.strategy_sha256(private.strategy_canonical_json(
               detail_row.capability_context_json
             )) and detail_row.search_admission_proof_checksum=
             private.strategy_sha256(private.strategy_canonical_json(
               detail_row.search_admission_proof_json
             )) as capability_current
       from app.sourcing_runs run_row
       join app.sourcing_run_jobs detail_row
         on detail_row.sourcing_run_id=run_row.id
       join app.job_runs job_row on job_row.id=detail_row.job_run_id
       where run_row.id=$1::uuid`,
      [run.sourcingRunId, run.correlationId, workflowRunId],
    ),
  );
  const preflight = admissionPreflight.rows[0];
  if (
    preflight?.generation_current !== true ||
    preflight.correlation_current !== true ||
    preflight.workflow_registered !== true ||
    preflight.request_current !== true ||
    preflight.request_hash_current !== true ||
    preflight.request_bytes_current !== true ||
    preflight.request_shape_current !== true ||
    preflight.exclusion_current !== true ||
    preflight.capability_current !== true
  ) {
    console.error(
      `Search admission preflight returned ${JSON.stringify(preflight)}.`,
    );
    fail();
  }

  const reserved = await workerTransaction(
    runtime,
    () =>
      repository.reserveSourcingSearchAttempt({
        correlationId: run.correlationId,
        expectedGeneration: 1,
        routeOrdinal: 0,
        sourcingRunId: run.sourcingRunId,
      }),
    switchRole,
  );
  if (reserved.outcome !== "reserved" || reserved.attemptNumber !== 1) {
    console.error(`Search reservation returned ${JSON.stringify(reserved)}.`);
    fail();
  }

  await migratorTransaction(owner, () =>
    owner.query(
      `update app.members
       set status='revoked',revoked_at=pg_catalog.transaction_timestamp(),
         updated_at=pg_catalog.transaction_timestamp()
       where id=$1::uuid`,
      [fixtureIds.memberId],
    ),
  );
  const revokedRequesterCalling = await workerTransaction(
    runtime,
    () =>
      repository.markSourcingSearchAttemptCalling({
        correlationId: run.correlationId,
        fence: reserved.fence,
      }),
    switchRole,
  );
  if (revokedRequesterCalling.outcome !== "claim_lost") fail();
  await migratorTransaction(owner, () =>
    owner.query(
      `update app.members
       set status='active',revoked_at=null,
         updated_at=pg_catalog.transaction_timestamp()
       where id=$1::uuid`,
      [fixtureIds.memberId],
    ),
  );

  const calling = await workerTransaction(
    runtime,
    () =>
      repository.markSourcingSearchAttemptCalling({
        correlationId: run.correlationId,
        fence: reserved.fence,
      }),
    switchRole,
  );
  if (calling.outcome !== "calling") {
    console.error(`Search calling transition returned ${calling.outcome}.`);
    fail();
  }
  const replayedCalling = await workerTransaction(
    runtime,
    () =>
      repository.markSourcingSearchAttemptCalling({
        correlationId: run.correlationId,
        fence: reserved.fence,
      }),
    switchRole,
  );
  if (replayedCalling.outcome !== "already_calling") fail();

  const observedAt = new Date().toISOString();
  const rawRows = [
    null,
    ...Array.from({ length: 51 }, (_, index) => ({
      crustdata_person_id: 10_000 + index,
      basic_profile: {
        headline: `Synthetic distributed systems engineer ${index}`,
        location: {
          city: "Toronto",
          country: "Canada",
          raw: "Toronto, Canada",
        },
        name: `Synthetic Candidate ${index}`,
      },
      contact_data: { email: `must-not-persist-${index}@example.invalid` },
      education: { schools: [] },
      experience: {
        employment_details: {
          current: [
            {
              company_industries: ["Software"],
              is_primary: true,
              name: "Synthetic Systems",
              position_id: `position-${index}`,
              start_date: "2024-01",
              title: "Engineer",
            },
          ],
          past: [],
        },
      },
      professional_network: {
        profile_picture_permalink: `https://images.example.test/${index}.jpg`,
      },
      social_handles: {
        professional_network_identifier: {
          profile_url: `https://www.linkedin.com/in/synthetic-${index}`,
        },
      },
    })),
  ];
  const normalized = await normalizeProfessionalSearchReceiptRows(rawRows, {
    observedAt,
  });
  if (normalized.accepted.length !== 51 || normalized.quarantined.length !== 1)
    fail();

  const staleSettlement = await workerTransaction(
    runtime,
    () =>
      repository.settleSourcingSearchAttempt({
        correlationId: run.correlationId,
        fence: { ...reserved.fence, claimToken: randomUUID() },
        result: {
          dispatched: true,
          errorCode: "provider_timeout",
          metadata: {
            creditsUsedMilli: null,
            privateRequestId: null,
            rateRemaining: null,
            retryAfterMs: null,
          },
          outcome: "ambiguous",
        },
      }),
    switchRole,
  );
  if (staleSettlement.outcome !== "stale") {
    console.error(
      `Stale Search settlement returned ${staleSettlement.outcome}.`,
    );
    fail();
  }
  const retainedPermit = await migratorTransaction(owner, () =>
    owner.query<{ readonly retained: boolean }>(
      `select exists(
         select 1 from app.sourcing_endpoint_call_gates
         where endpoint='search' and attempt_id=$1::uuid and permit_id=$2::uuid
           and claim_token=$3::uuid
       ) as retained`,
      [
        reserved.fence.attemptId,
        reserved.fence.permitId,
        reserved.fence.claimToken,
      ],
    ),
  );
  if (retainedPermit.rows[0]?.retained !== true) fail();

  const failedBeforeDispatch = await workerTransaction(
    runtime,
    () =>
      repository.settleSourcingSearchAttempt({
        correlationId: run.correlationId,
        fence: reserved.fence,
        result: {
          dispatched: false,
          errorCode: "provider_not_configured",
          metadata: {
            creditsUsedMilli: null,
            privateRequestId: null,
            rateRemaining: null,
            retryAfterMs: null,
          },
          outcome: "failed",
        },
      }),
    switchRole,
  );
  if (failedBeforeDispatch.outcome !== "failed_before_dispatch") fail();
  await migratorTransaction(owner, async () => {
    await owner.query(
      `update app.sourcing_endpoint_call_gates
       set next_allowed_at=pg_catalog.clock_timestamp()-interval '1 second',
         cooldown_until=pg_catalog.clock_timestamp()-interval '1 second'
       where endpoint='search'`,
    );
    await owner.query(
      `update app.crust_token_rate_gate
       set next_allowed_at=pg_catalog.clock_timestamp()-interval '1 second',
         cooldown_until=pg_catalog.clock_timestamp()-interval '1 second'
       where singleton`,
    );
  });
  const safelyRetried = await workerTransaction(
    runtime,
    () =>
      repository.reserveSourcingSearchAttempt({
        correlationId: run.correlationId,
        expectedGeneration: 1,
        routeOrdinal: 0,
        sourcingRunId: run.sourcingRunId,
      }),
    switchRole,
  );
  if (
    safelyRetried.outcome !== "reserved" ||
    safelyRetried.attemptNumber !== 2
  ) {
    console.error(
      `Safe Search retry returned ${JSON.stringify(safelyRetried)}.`,
    );
    fail();
  }
  const retriedCalling = await workerTransaction(
    runtime,
    () =>
      repository.markSourcingSearchAttemptCalling({
        correlationId: run.correlationId,
        fence: safelyRetried.fence,
      }),
    switchRole,
  );
  if (retriedCalling.outcome !== "calling") fail();

  const settlementInput = {
    correlationId: run.correlationId,
    fence: safelyRetried.fence,
    result: {
      dispatched: true as const,
      metadata: {
        creditsUsedMilli: 3_000,
        privateRequestId: "synthetic-search-request",
        rateRemaining: 29,
        retryAfterMs: null,
      },
      outcome: "accepted" as const,
      value: {
        apiVersion: "2025-11-01" as const,
        cursorState: "provider_exhausted" as const,
        nextCursor: null,
        observedAt,
        profiles: normalized.accepted,
        quarantines: normalized.quarantined,
        responseBytes: 8_192,
        responseChecksum: "e".repeat(64),
        returnedCount: 52,
        schemaVersion: 1 as const,
        totalCount: 52,
      },
    },
  };
  const settled = await workerTransaction(
    runtime,
    () => repository.settleSourcingSearchAttempt(settlementInput),
    switchRole,
  );
  if (
    settled.outcome !== "receipt_stored" ||
    settled.acceptedCount !== 51 ||
    settled.quarantinedCount !== 1
  ) {
    console.error(`Search settlement returned ${JSON.stringify(settled)}.`);
    fail();
  }
  const replayedSettlement = await workerTransaction(
    runtime,
    () => repository.settleSourcingSearchAttempt(settlementInput),
    switchRole,
  );
  if (replayedSettlement.outcome !== "already_settled") fail();

  const ready = await workerTransaction(
    runtime,
    () =>
      repository.loadSourcingSearchReceipt({
        correlationId: run.correlationId,
        expectedGeneration: 1,
        routeOrdinal: 0,
        sourcingRunId: run.sourcingRunId,
      }),
    switchRole,
  );
  if (
    ready.outcome !== "ready" ||
    ready.nextOrdinal !== 1 ||
    ready.returnedCount !== 52
  ) {
    console.error(`Search receipt load returned ${JSON.stringify(ready)}.`);
    fail();
  }
  const firstChunk = await workerTransaction(
    runtime,
    () =>
      repository.ingestSourcingSearchReceiptChunk({
        correlationId: run.correlationId,
        expectedGeneration: 1,
        maximumRows: 50,
        routeOrdinal: 0,
        sourcingRunId: run.sourcingRunId,
      }),
    switchRole,
  );
  if (
    firstChunk.outcome !== "advanced" ||
    firstChunk.nextOrdinal !== 51 ||
    firstChunk.ingestedCount !== 50 ||
    firstChunk.quarantinedCount !== 1
  ) {
    console.error(
      `First Search ingestion returned ${JSON.stringify(firstChunk)}.`,
    );
    fail();
  }
  const secondChunk = await workerTransaction(
    runtime,
    () =>
      repository.ingestSourcingSearchReceiptChunk({
        correlationId: run.correlationId,
        expectedGeneration: 1,
        maximumRows: 50,
        routeOrdinal: 0,
        sourcingRunId: run.sourcingRunId,
      }),
    switchRole,
  );
  if (
    secondChunk.outcome !== "completed" ||
    secondChunk.nextOrdinal !== 52 ||
    secondChunk.ingestedCount !== 51 ||
    secondChunk.quarantinedCount !== 1
  ) {
    console.error(
      `Second Search ingestion returned ${JSON.stringify(secondChunk)}.`,
    );
    fail();
  }
  const replayedChunk = await workerTransaction(
    runtime,
    () =>
      repository.ingestSourcingSearchReceiptChunk({
        correlationId: run.correlationId,
        expectedGeneration: 1,
        maximumRows: 50,
        routeOrdinal: 0,
        sourcingRunId: run.sourcingRunId,
      }),
    switchRole,
  );
  if (replayedChunk.outcome !== "completed") fail();

  const evidence = await migratorTransaction(owner, () =>
    owner.query<{
      readonly attempts: string;
      readonly contact_free: boolean;
      readonly people: string;
      readonly photos: string;
      readonly quarantines: string;
      readonly references: string;
      readonly rows: string;
      readonly settlements: string;
      readonly snapshots: string;
    }>(
      `select
       (select count(*)::text from app.sourcing_provider_attempts
        where sourcing_run_id=$1::uuid) as attempts,
       (select not private.sourcing_search_contains_contact_data(
          normalized_response_json
        ) from app.sourcing_search_receipts
        where sourcing_run_id=$1::uuid) as contact_free,
       (select count(distinct person_id)::text
        from app.sourcing_search_profile_references
        where sourcing_run_id=$1::uuid) as people,
       (select count(*)::text from app.sourcing_search_receipt_rows
        where sourcing_run_id=$1::uuid and state='ingested') as rows,
       (select count(*)::text from app.sourcing_search_quarantines
        where sourcing_run_id=$1::uuid) as quarantines,
       (select count(*)::text from app.sourcing_search_profile_references
        where sourcing_run_id=$1::uuid) as references,
       (select count(*)::text from app.sourcing_search_settlements
        where sourcing_run_id=$1::uuid) as settlements,
       (select count(*)::text from app.person_profile_snapshots snapshot
        join app.sourcing_search_profile_references reference_row
          on reference_row.profile_snapshot_id=snapshot.id
        where reference_row.sourcing_run_id=$1::uuid
          and snapshot.evidence_scope='search') as snapshots,
       (select count(*)::text from app.person_profile_snapshots snapshot
        join app.sourcing_search_profile_references reference_row
          on reference_row.profile_snapshot_id=snapshot.id
        join app.people person_row on person_row.id=reference_row.person_id
        where reference_row.sourcing_run_id=$1::uuid
          and snapshot.photo_url is not null and person_row.photo_url is not null)
        as photos`,
      [run.sourcingRunId],
    ),
  );
  const row = evidence.rows[0];
  if (
    row?.attempts !== "2" ||
    row.contact_free !== true ||
    row.people !== "51" ||
    row.rows !== "51" ||
    row.quarantines !== "1" ||
    row.references !== "51" ||
    row.settlements !== "2" ||
    row.snapshots !== "51" ||
    row.photos !== "51"
  ) {
    console.error(
      `Search persistence evidence returned ${JSON.stringify(row)}.`,
    );
    fail();
  }
}

async function verifyAmbiguousReplacementAndLateSettlement(
  owner: Client,
  workerRuntime: Client,
  webRuntime: Client,
  fixtureIds: FixtureIds,
  run: Readonly<{
    correlationId: string;
    jobRunId: string;
    outboxEventId: string;
    sourcingRunId: string;
  }>,
  switchRole: boolean,
): Promise<void> {
  const workerRepository = createSourcingSearchRepository(
    queryExecutor(workerRuntime),
  );
  const workerBatchRepository = createSourcingBatchRepository(
    queryExecutor(workerRuntime),
  );
  const webBatchRepository = createSourcingBatchRepository(
    queryExecutor(webRuntime),
  );
  const workflowRunId = `sourcing-search-replacement:${run.jobRunId}`;
  await migratorTransaction(owner, async () => {
    const published = await owner.query<{ readonly id: string }>(
      `update app.outbox_events
       set status='succeeded',published_at=pg_catalog.transaction_timestamp(),
         last_attempt_at=pg_catalog.transaction_timestamp()
       where id=$1::uuid and status='pending'
       returning id::text`,
      [run.outboxEventId],
    );
    if (published.rows[0]?.id !== run.outboxEventId) fail();
  });
  const registration = await workerTransaction(
    workerRuntime,
    () =>
      workerRepository.registerSourcingRunWorkflow({
        correlationId: run.correlationId,
        expectedCompanyId: fixtureIds.companyId,
        expectedRoleId: fixtureIds.roleId,
        outboxEventId: run.outboxEventId,
        sourcingRunId: run.sourcingRunId,
        workflowRunId,
      }),
    switchRole,
  );
  if (registration.outcome !== "registered" || registration.generation !== 1) {
    console.error(
      `Replacement registration returned ${JSON.stringify(registration)}.`,
    );
    fail();
  }

  const firstAttempt = Object.freeze({
    attemptNumber: 1,
    fence: Object.freeze({
      attemptId: randomUUID(),
      claimToken: randomUUID(),
      expectedGeneration: 1,
      jobRunId: run.jobRunId,
      permitId: randomUUID(),
      routeOrdinal: 0,
      runId: run.sourcingRunId,
    }),
  });
  await migratorTransaction(owner, async () => {
    await owner.query(
      `insert into app.sourcing_provider_attempts(
         id,provider_connection_id,provider,endpoint,work_kind,work_id,
         sourcing_run_id,generation,attempt_number,idempotency_key,
         request_hash,request_cardinality,max_credits_milli,state,claim_token,
         permit_id,lease_expires_at,possible_dispatch_at,created_at,updated_at
       ) select
         $1::uuid,$2::uuid,'crust','search','sourcing_run',$3::uuid,$3::uuid,
         1,1,'search:'||$3::text||':1',detail_row.request_hash,
         run_row.requested_batch_size,
         detail_row.initial_search_credit_ceiling_milli,'calling',$4::uuid,
         $5::uuid,pg_catalog.clock_timestamp()-interval '1 second',
         pg_catalog.clock_timestamp()-interval '2 minutes',
         pg_catalog.clock_timestamp()-interval '3 minutes',
         pg_catalog.clock_timestamp()-interval '2 minutes'
       from app.sourcing_run_jobs detail_row
       join app.sourcing_runs run_row
         on run_row.id=detail_row.sourcing_run_id
       where detail_row.job_run_id=$6::uuid`,
      [
        firstAttempt.fence.attemptId,
        fixtureIds.connectionId,
        run.sourcingRunId,
        firstAttempt.fence.claimToken,
        firstAttempt.fence.permitId,
        run.jobRunId,
      ],
    );
    await owner.query(
      `update app.job_runs
       set status='processing',claim_token=$2::uuid,
         lease_expires_at=pg_catalog.clock_timestamp()-interval '1 second',
         execution_attempt_count=execution_attempt_count+1,
         started_at=coalesce(started_at,pg_catalog.clock_timestamp()),
         heartbeat_at=pg_catalog.clock_timestamp()
       where id=$1::uuid`,
      [firstAttempt.fence.jobRunId, firstAttempt.fence.claimToken],
    );
    await owner.query(
      `update app.sourcing_runs
       set status='running',started_at=coalesce(
         started_at,pg_catalog.clock_timestamp()
       ) where id=$1::uuid`,
      [run.sourcingRunId],
    );
    await owner.query(
      `insert into app.sourcing_endpoint_call_gates(
         endpoint,permit_id,attempt_id,work_id,generation,claim_token,
         acquired_at,expires_at,next_allowed_at,cooldown_until
       ) values(
         'search',$1::uuid,$2::uuid,$3::uuid,1,$4::uuid,
         pg_catalog.clock_timestamp()-interval '2 minutes',
         pg_catalog.clock_timestamp()-interval '1 second',
         pg_catalog.clock_timestamp()-interval '1 second',
         pg_catalog.clock_timestamp()-interval '1 second'
       ) on conflict(endpoint) do update set
         permit_id=excluded.permit_id,attempt_id=excluded.attempt_id,
         work_id=excluded.work_id,generation=excluded.generation,
         claim_token=excluded.claim_token,acquired_at=excluded.acquired_at,
         expires_at=excluded.expires_at,
         next_allowed_at=pg_catalog.clock_timestamp()-interval '1 second',
         cooldown_until=pg_catalog.clock_timestamp()-interval '1 second'
       `,
      [
        firstAttempt.fence.permitId,
        firstAttempt.fence.attemptId,
        run.sourcingRunId,
        firstAttempt.fence.claimToken,
      ],
    );
    await owner.query(
      `update app.crust_token_rate_gate
       set next_allowed_at=pg_catalog.clock_timestamp()-interval '1 second',
         cooldown_until=pg_catalog.clock_timestamp()-interval '1 second'
       where singleton`,
    );
    const effect = await owner.query<{ readonly outcome: string }>(
      `select outcome from private.claim_provider_effect(
         'provider_effect:crust',$1::text,$1::text,120
       )`,
      [`v1|search|${firstAttempt.fence.attemptId}`],
    );
    if (effect.rows[0]?.outcome !== "claimed") fail();
  });
  const needsAuthorization = await workerTransaction(
    workerRuntime,
    () =>
      workerRepository.reserveSourcingSearchAttempt({
        correlationId: run.correlationId,
        expectedGeneration: 1,
        routeOrdinal: 0,
        sourcingRunId: run.sourcingRunId,
      }),
    switchRole,
  );
  if (needsAuthorization.outcome !== "replacement_authorization_required") {
    console.error(
      `Replacement recovery returned ${JSON.stringify(needsAuthorization)}.`,
    );
    fail();
  }

  const reconciled = await workerTransaction(
    workerRuntime,
    () =>
      reconcileSourcingRun(workerBatchRepository, {
        correlationId: run.correlationId,
        sourcingRunId: run.sourcingRunId,
      }),
    switchRole,
  );
  if (
    reconciled.outcome !== "reconciled" ||
    reconciled.status !== "partially_completed"
  ) {
    console.error(
      `Replacement reconciliation returned ${JSON.stringify(reconciled)}.`,
    );
    fail();
  }
  const progress = await webTransaction(
    webRuntime,
    () =>
      loadSourcingRunProgress(webBatchRepository, {
        actorAuthUserId: fixtureIds.authUserId,
        actorMemberId: fixtureIds.memberId,
        roleId: fixtureIds.roleId,
        sourcingRunId: run.sourcingRunId,
      }),
    switchRole,
  );
  if (
    progress.outcome !== "available" ||
    progress.progress.status !== "partially_completed"
  ) {
    console.error(`Replacement progress returned ${JSON.stringify(progress)}.`);
    fail();
  }
  const retryQuote = await webTransaction(
    webRuntime,
    () =>
      loadSourcingRunRetryQuote(webBatchRepository, {
        actorAuthUserId: fixtureIds.authUserId,
        actorMemberId: fixtureIds.memberId,
        expectedCompletionRevision: progress.progress.completionRevision,
        expectedGeneration: progress.progress.generation,
        expectedProgressChecksum: progress.progress.progressChecksum,
        roleId: fixtureIds.roleId,
        sourcingRunId: run.sourcingRunId,
      }),
    switchRole,
  );
  if (
    retryQuote.outcome !== "available" ||
    !retryQuote.quote.searchReplacementRequired ||
    retryQuote.quote.evaluationReplacementCount !== 0 ||
    retryQuote.quote.additionalSearchMilliCredits <= 0
  ) {
    console.error(`Replacement quote returned ${JSON.stringify(retryQuote)}.`);
    fail();
  }
  const authorization = await webTransaction(
    webRuntime,
    () =>
      retrySourcingRunMissing(webBatchRepository, {
        actorAuthUserId: fixtureIds.authUserId,
        actorMemberId: fixtureIds.memberId,
        correlationId: randomUUID(),
        expectedCompletionRevision: progress.progress.completionRevision,
        expectedGeneration: progress.progress.generation,
        expectedProgressChecksum: progress.progress.progressChecksum,
        expectedQuoteChecksum: retryQuote.quote.quoteChecksum,
        idempotencyKey: randomUUID(),
        reason: "Approve one synthetic ambiguous Search replacement.",
        roleId: fixtureIds.roleId,
        sourcingRunId: run.sourcingRunId,
      }),
    switchRole,
  );
  if (
    authorization.outcome !== "authorized" ||
    !authorization.searchReplacementAuthorized ||
    authorization.evaluationReplacementCount !== 0 ||
    authorization.additionalSearchMilliCredits <= 0
  ) {
    console.error(
      `Replacement authorization returned ${JSON.stringify(authorization)}.`,
    );
    fail();
  }
  const secondAttempt = await workerTransaction(
    workerRuntime,
    () =>
      workerRepository.reserveSourcingSearchAttempt({
        correlationId: run.correlationId,
        expectedGeneration: 1,
        routeOrdinal: 0,
        sourcingRunId: run.sourcingRunId,
      }),
    switchRole,
  );
  if (
    secondAttempt.outcome !== "reserved" ||
    secondAttempt.attemptNumber !== 2
  ) {
    console.error(
      `Replacement second reserve returned ${JSON.stringify(secondAttempt)}.`,
    );
    fail();
  }
  const secondCalling = await workerTransaction(
    workerRuntime,
    () =>
      workerRepository.markSourcingSearchAttemptCalling({
        correlationId: run.correlationId,
        fence: secondAttempt.fence,
      }),
    switchRole,
  );
  if (secondCalling.outcome !== "calling") {
    console.error(
      `Replacement second call fence returned ${JSON.stringify(secondCalling)}.`,
    );
    fail();
  }

  const observedAt = new Date().toISOString();
  const emptyAcceptedResult = {
    dispatched: true as const,
    metadata: {
      creditsUsedMilli: 1_000,
      privateRequestId: "synthetic-replacement-request",
      rateRemaining: 17,
      retryAfterMs: null,
    },
    outcome: "accepted" as const,
    value: {
      apiVersion: "2025-11-01" as const,
      cursorState: "provider_exhausted" as const,
      nextCursor: null,
      observedAt,
      profiles: [],
      quarantines: [],
      responseBytes: 128,
      responseChecksum: "c".repeat(64),
      returnedCount: 0,
      schemaVersion: 1 as const,
      totalCount: 0,
    },
  };
  const replacementSettled = await workerTransaction(
    workerRuntime,
    () =>
      workerRepository.settleSourcingSearchAttempt({
        correlationId: run.correlationId,
        fence: secondAttempt.fence,
        result: emptyAcceptedResult,
      }),
    switchRole,
  );
  if (replacementSettled.outcome !== "receipt_stored") {
    console.error(
      `Replacement settlement returned ${JSON.stringify(replacementSettled)}.`,
    );
    fail();
  }
  const lateSettled = await workerTransaction(
    workerRuntime,
    () =>
      workerRepository.settleSourcingSearchAttempt({
        correlationId: run.correlationId,
        fence: firstAttempt.fence,
        result: {
          ...emptyAcceptedResult,
          metadata: {
            ...emptyAcceptedResult.metadata,
            privateRequestId: "synthetic-late-request",
          },
          value: {
            ...emptyAcceptedResult.value,
            responseChecksum: "d".repeat(64),
          },
        },
      }),
    switchRole,
  );
  if (lateSettled.outcome !== "receipt_stored") {
    console.error(`Late settlement returned ${JSON.stringify(lateSettled)}.`);
    fail();
  }

  const evidence = await migratorTransaction(owner, () =>
    owner.query<{
      readonly attempts: string;
      readonly authorizations: string;
      readonly selected_receipts: string;
      readonly settlements: string;
      readonly superseded_receipts: string;
    }>(
      `select
       (select count(*)::text from app.sourcing_provider_attempts
        where sourcing_run_id=$1::uuid) as attempts,
       (select count(*)::text
        from app.sourcing_search_replacement_authorizations
        where sourcing_run_id=$1::uuid) as authorizations,
       (select count(*)::text from app.sourcing_search_receipts
        where sourcing_run_id=$1::uuid and selected_for_ingestion)
        as selected_receipts,
       (select count(*)::text from app.sourcing_search_receipts
        where sourcing_run_id=$1::uuid and not selected_for_ingestion
          and ingestion_state='superseded') as superseded_receipts,
       (select count(*)::text from app.sourcing_search_settlements
        where sourcing_run_id=$1::uuid) as settlements`,
      [run.sourcingRunId],
    ),
  );
  const row = evidence.rows[0];
  if (
    row?.attempts !== "2" ||
    row.authorizations !== "1" ||
    row.selected_receipts !== "1" ||
    row.superseded_receipts !== "1" ||
    row.settlements !== "2"
  ) {
    console.error(
      `Ambiguous replacement evidence returned ${JSON.stringify(row)}.`,
    );
    fail();
  }
}

async function prepareIntent(
  runtime: Client,
  fixture: Fixture,
  switchRole: boolean,
): Promise<PreparedSourcingRunIntent> {
  const repository = createSourcingRunRepository(queryExecutor(runtime));
  const loaded = await webTransaction(
    runtime,
    () =>
      repository.loadSourcingRunPreparation({
        actorAuthUserId: fixture.ids.authUserId,
        actorMemberId: fixture.ids.memberId,
        roleId: fixture.ids.roleId,
      }),
    switchRole,
  );
  if (loaded.outcome !== "loaded") fail();
  const preparation = loaded.preparation;
  const readiness = await assessStrategyExecutionReadiness({
    accountContext: preparation.accountContext,
    approved: preparation.approved,
    asOfDateUtc: preparation.asOfDateUtc,
    content: preparation.strategy.content,
    exactVersionId: preparation.strategy.identity.strategyVersionId,
    filtersSchemaVersion: preparation.strategy.identity.filtersSchemaVersion,
    indexedValueChecks: preparation.indexedValueChecks,
    mappingContractId: preparation.strategy.identity.mappingContractId,
    roleActive: preparation.roleActive,
    upstreamCurrent: preparation.upstreamCurrent,
  });
  if (readiness.outcome !== "supported") fail();
  const result = await prepareSourcingRunRequest({
    command: {
      actorAuthUserId: fixture.ids.authUserId,
      actorMemberId: fixture.ids.memberId,
      correlationId: fixture.ids.startCorrelationId,
      expectedRoleLockVersion: preparation.roleLockVersion,
      expectedStrategy: preparation.strategy.identity,
      idempotencyKey: fixture.ids.startIdempotencyKey,
      requestedBatchSize: 300,
      roleId: fixture.ids.roleId,
      strategyFeedbackReviewId:
        preparation.feedbackReadiness.outcome === "accepted"
          ? preparation.feedbackReadiness.strategyFeedbackReviewId
          : null,
    },
    preparation,
  });
  if (!result.ok) fail();
  return result.intent;
}

async function evidence(owner: Client, fixtureIds: FixtureIds) {
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query<PersistedEvidence>(
      `select
         (select pg_catalog.count(*)::integer from app.sourcing_runs
          where role_id=$1::uuid) as run_count,
         (select pg_catalog.count(*)::integer from app.sourcing_runs
          where role_id=$1::uuid and source='crust_search'
            and status in ('queued','running','evaluating','partially_completed'))
           as active_count,
         (select pg_catalog.count(*)::integer from app.sourcing_run_jobs
          where role_id=$1::uuid) as job_count,
         (select pg_catalog.count(*)::integer from app.outbox_events
          where event_type='provena/sourcing-run.execute.requested.v1'
            and payload_json->>'roleId'=$1::text) as outbox_count,
         (select pg_catalog.count(*)::integer from app.idempotency_records
          where scope in ($2::text,$3::text)) as idempotency_count,
         (select pg_catalog.count(*)::integer from app.audit_events
          where member_id=$4::uuid
            and action in ('role.activated_for_sourcing','sourcing.run_requested'))
           as audit_count`,
      [
        fixtureIds.roleId,
        `role.activate_sourcing:${fixtureIds.memberId}:${fixtureIds.roleId}`,
        `sourcing.run:${fixtureIds.memberId}:${fixtureIds.roleId}`,
        fixtureIds.memberId,
      ],
    );
    await owner.query("commit");
    const row = result.rows[0];
    if (row === undefined) fail();
    return row;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function requireBlockedBy(
  observer: Client,
  blockedProcessId: number,
  blockingProcessId: number,
) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const result = await observer.query<{ is_blocked: boolean }>(
      `select $1::integer=any(pg_catalog.pg_blocking_pids($2::integer))
         as is_blocked`,
      [blockingProcessId, blockedProcessId],
    );
    if (result.rows[0]?.is_blocked === true) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  const status = await observer.query<{
    readonly blocking_pids: readonly number[];
    readonly state: string | null;
    readonly wait_event: string | null;
    readonly wait_event_type: string | null;
  }>(
    `select pg_catalog.pg_blocking_pids($1::integer) as blocking_pids,
       state,wait_event_type,wait_event
     from pg_catalog.pg_stat_activity where pid=$1::integer`,
    [blockedProcessId],
  );
  console.error(
    `Overlap observation: ${JSON.stringify(status.rows[0] ?? null)} expected blocker ${blockingProcessId}.`,
  );
  fail();
}

function exactEvidence(actual: PersistedEvidence, expected: PersistedEvidence) {
  if (
    actual.active_count !== expected.active_count ||
    actual.audit_count !== expected.audit_count ||
    actual.idempotency_count !== expected.idempotency_count ||
    actual.job_count !== expected.job_count ||
    actual.outbox_count !== expected.outbox_count ||
    actual.run_count !== expected.run_count
  ) {
    console.error(
      `Sourcing Run evidence mismatch: actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}.`,
    );
    fail();
  }
}

async function verify(target: VerificationTarget): Promise<void> {
  const fixtureIds = ids();
  const owner = ownerClient(
    target.databaseUrl,
    "provena_sourcing_run_concurrency_observer",
  );
  const first = ownerClient(
    target.runtimeDatabaseUrl,
    "provena_sourcing_run_concurrency_runtime_a",
  );
  const second = ownerClient(
    target.runtimeDatabaseUrl,
    "provena_sourcing_run_concurrency_runtime_b",
  );
  const worker = ownerClient(
    target.workerDatabaseUrl,
    "provena_sourcing_run_concurrency_worker",
  );
  let ownerConnected = false;
  let firstConnected = false;
  let secondConnected = false;
  let workerConnected = false;
  let firstOpen = false;
  let secondOpen = false;
  let fixtureOwned = false;
  let failed = false;
  let stage = "verify target";
  try {
    if (!(await target.verify())) fail();
    stage = "connect";
    await owner.connect();
    ownerConnected = true;
    await first.connect();
    firstConnected = true;
    await second.connect();
    secondConnected = true;
    await worker.connect();
    workerConnected = true;
    stage = "create fixture";
    const fixture = await createFixture(owner, fixtureIds);
    fixtureOwned = true;

    stage = "activate and persist exact synthetic indexed preflight";
    await activateFixtureForSourcing(
      first,
      worker,
      fixture,
      target.switchRuntimeRole,
    );
    stage = "activation evidence";
    exactEvidence(await evidence(owner, fixtureIds), {
      active_count: 0,
      audit_count: 1,
      idempotency_count: 1,
      job_count: 0,
      outbox_count: 0,
      run_count: 0,
    });

    stage = "prepare start intent";
    const intent = await prepareIntent(
      first,
      fixture,
      target.switchRuntimeRole,
    );
    const firstRepository = createSourcingRunRepository(queryExecutor(first));
    const secondRepository = createSourcingRunRepository(queryExecutor(second));
    const firstPid = (
      await first.query<{ process_id: number }>(
        "select pg_catalog.pg_backend_pid() as process_id",
      )
    ).rows[0]?.process_id;
    const secondPid = (
      await second.query<{ process_id: number }>(
        "select pg_catalog.pg_backend_pid() as process_id",
      )
    ).rows[0]?.process_id;
    if (firstPid === undefined || secondPid === undefined) fail();

    stage = "first start";
    await first.query("begin");
    firstOpen = true;
    if (target.switchRuntimeRole)
      await first.query("set local role provena_web");
    const created = await firstRepository.startSourcingRun(intent);
    if (created.outcome !== "created" || created.replayed) fail();

    stage = "overlapping start";
    await second.query("begin");
    secondOpen = true;
    if (target.switchRuntimeRole)
      await second.query("set local role provena_web");
    const losingIntent = Object.freeze({
      ...intent,
      correlationId: fixtureIds.loserCorrelationId,
      idempotencyKey: fixtureIds.loserIdempotencyKey,
    });
    const pendingLoser = secondRepository.startSourcingRun(losingIntent).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ error, ok: false as const }),
    );
    stage = "overlap blocking evidence";
    await requireBlockedBy(owner, secondPid, firstPid);
    stage = "commit winning start";
    await first.query("commit");
    firstOpen = false;
    stage = "overlapping start outcome";
    const loser = await pendingLoser;
    if (!loser.ok || loser.value.outcome !== "previous_run_incomplete") {
      console.error(
        `Overlapping start returned ${loser.ok ? loser.value.outcome : loser.error instanceof Error ? loser.error.message : "unknown error"}.`,
      );
      fail();
    }
    await second.query("commit");
    secondOpen = false;

    stage = "exact replay";
    const replayed = await webTransaction(
      first,
      () => firstRepository.startSourcingRun(intent),
      target.switchRuntimeRole,
    );
    if (
      replayed.outcome !== "replayed" ||
      !replayed.replayed ||
      replayed.sourcingRunId !== created.sourcingRunId
    ) {
      fail();
    }
    stage = "changed-payload refusal";
    const changedPayload = await webTransaction(
      first,
      () =>
        firstRepository.startSourcingRun(
          Object.freeze({
            ...intent,
            requestedBatchSize: 301,
            reservedSearchMilliCredits: 9_030,
          }),
        ),
      target.switchRuntimeRole,
    );
    if (changedPayload.outcome !== "idempotency_conflict") fail();
    stage = "stale refusal";
    const stale = await webTransaction(
      first,
      () =>
        firstRepository.startSourcingRun(
          Object.freeze({
            ...intent,
            correlationId: fixtureIds.staleCorrelationId,
            expectedStrategy: Object.freeze({
              ...intent.expectedStrategy,
              contentChecksum: "f".repeat(64),
            }),
            idempotencyKey: fixtureIds.staleIdempotencyKey,
          }),
        ),
      target.switchRuntimeRole,
    );
    if (stale.outcome !== "stale") fail();
    stage = "search workflow and receipt ingestion";
    // The indexed preflight now answers as soon as its last value is checked,
    // so the shared Crust pacing it just took can still be held here.
    await releaseSearchPacing(owner);
    await verifySearchWorkflow(
      owner,
      worker,
      fixtureIds,
      created,
      target.switchRuntimeRole,
    );
    stage = "complete first synthetic run";
    await migratorTransaction(owner, async () => {
      await owner.query(
        `update app.sourcing_runs
         set status='completed',completed_at=pg_catalog.transaction_timestamp()
         where id=$1::uuid and status='evaluating'`,
        [created.sourcingRunId],
      );
      // This request-concurrency fixture supplies an explicit historical
      // completion; A5-14 independently proves real scoring completion.
      await owner.query(
        "select private.insert_sourcing_run_completion_revision($1::uuid,'completed'::app.run_status,null,null)",
        [created.sourcingRunId],
      );
      const reviewRequest = await owner.query<{
        result: { outcome: string; reviewId: string };
      }>(
        `select private.request_strategy_feedback_review(
           $1::uuid,$2::uuid,$3::uuid,$4::uuid,completion.id,
           completion.counts_checksum,strategy_row.current_version_id,
           strategy_row.lock_version,$5::uuid,$6::uuid
         ) as result
         from app.sourcing_run_completion_revisions completion
         join app.strategies strategy_row on strategy_row.role_id=completion.role_id
         where completion.sourcing_run_id=$4::uuid
         order by completion.completion_revision desc limit 1`,
        [
          fixtureIds.memberId,
          fixtureIds.authUserId,
          fixtureIds.roleId,
          created.sourcingRunId,
          randomUUID(),
          randomUUID(),
        ],
      );
      const review = reviewRequest.rows[0]?.result;
      if (review?.outcome !== "no_change") fail();
      const acceptance = await owner.query<{ result: { outcome: string } }>(
        `select private.accept_strategy_feedback_review(
           $1::uuid,$2::uuid,$3::uuid,review.id,review.base_strategy_version_id,
           review.completion_revision_id,review.counts_checksum,
           strategy_row.lock_version,review.proposal_checksum,
           'Accept the unchanged Strategy for this isolated concurrency scenario.',
           false,$5::uuid,$6::uuid
         ) as result from app.strategy_feedback_reviews review
         join app.strategies strategy_row on strategy_row.role_id=review.role_id
         where review.id=$4::uuid`,
        [
          fixtureIds.memberId,
          fixtureIds.authUserId,
          fixtureIds.roleId,
          review.reviewId,
          randomUUID(),
          randomUUID(),
        ],
      );
      if (acceptance.rows[0]?.result.outcome !== "accepted") fail();
      await owner.query(
        `update app.sourcing_endpoint_call_gates
         set next_allowed_at=pg_catalog.clock_timestamp()-interval '1 second',
           cooldown_until=pg_catalog.clock_timestamp()-interval '1 second'
         where endpoint='search'`,
      );
      await owner.query(
        `update app.crust_token_rate_gate
         set next_allowed_at=pg_catalog.clock_timestamp()-interval '1 second',
           cooldown_until=pg_catalog.clock_timestamp()-interval '1 second'
         where singleton`,
      );
    });
    stage = "prepare replacement scenario";
    const replacementIntent = await prepareIntent(
      first,
      fixture,
      target.switchRuntimeRole,
    );
    const replacementRun = await webTransaction(
      first,
      () =>
        firstRepository.startSourcingRun(
          Object.freeze({
            ...replacementIntent,
            correlationId: randomUUID(),
            idempotencyKey: randomUUID(),
          }),
        ),
      target.switchRuntimeRole,
    );
    if (replacementRun.outcome !== "created" || replacementRun.replayed) fail();
    stage = "ambiguous replacement and late settlement";
    await verifyAmbiguousReplacementAndLateSettlement(
      owner,
      worker,
      first,
      fixtureIds,
      replacementRun,
      target.switchRuntimeRole,
    );
    stage = "final evidence";
    exactEvidence(await evidence(owner, fixtureIds), {
      active_count: 1,
      audit_count: 3,
      idempotency_count: 3,
      job_count: 2,
      outbox_count: 2,
      run_count: 2,
    });
    if (!(await target.verify())) fail();
  } catch (error) {
    console.error(
      `Sourcing Run concurrency stage failed: ${stage} (${error instanceof Error ? error.message : "unknown error"}).`,
    );
    failed = true;
  } finally {
    if (firstConnected && firstOpen) {
      await first.query("rollback").catch(() => (failed = true));
    }
    if (secondConnected && secondOpen) {
      await second.query("rollback").catch(() => (failed = true));
    }
    if (ownerConnected && fixtureOwned) {
      await removeFixture(owner, fixtureIds).catch(() => (failed = true));
    }
    await Promise.all([
      ownerConnected ? owner.end().catch(() => (failed = true)) : undefined,
      firstConnected ? first.end().catch(() => (failed = true)) : undefined,
      secondConnected ? second.end().catch(() => (failed = true)) : undefined,
      workerConnected ? worker.end().catch(() => (failed = true)) : undefined,
    ]);
  }
  if (failed) fail();
}

async function activateFixtureForSourcing(
  runtime: Client,
  worker: Client,
  fixture: Fixture,
  switchRole: boolean,
): Promise<void> {
  const fixtureIds = fixture.ids;
  const runtimeRepository = createSourcingRunRepository(queryExecutor(runtime));
  const beforeActivation = await webTransaction(
    runtime,
    () =>
      runtimeRepository.loadSourcingRunPreparation({
        actorAuthUserId: fixtureIds.authUserId,
        actorMemberId: fixtureIds.memberId,
        roleId: fixtureIds.roleId,
      }),
    switchRole,
  );
  if (beforeActivation.outcome !== "loaded") {
    console.error(
      `Sourcing Run activation-base load returned ${beforeActivation.outcome}.`,
    );
    fail();
  }
  const activated = await webTransaction(
    runtime,
    () =>
      runtimeRepository.activateRoleForSourcing({
        actorAuthUserId: fixtureIds.authUserId,
        actorMemberId: fixtureIds.memberId,
        correlationId: fixtureIds.activationCorrelationId,
        expectedRoleLockVersion: beforeActivation.preparation.roleLockVersion,
        expectedStrategy: beforeActivation.preparation.strategy.identity,
        idempotencyKey: fixtureIds.activationIdempotencyKey,
        reviewedTimeZone: "America/Toronto",
        roleId: fixtureIds.roleId,
      }),
    switchRole,
  );
  if (activated.outcome !== "activated" || activated.replayed) fail();

  const indexed = createStrategyIndexedPreflightRepository(
    queryExecutor(worker),
  );
  const checked = await checkStrategyIndexedValues(
    {
      actorAuthUserId: fixtureIds.authUserId,
      actorMemberId: fixtureIds.memberId,
      roleId: fixtureIds.roleId,
      strategyVersionId: fixtureIds.strategyVersionId,
      correlationId: randomUUID(),
    },
    {
      store: {
        admitStrategyIndexedPreflight: (input) =>
          workerTransaction(
            worker,
            () => indexed.admitStrategyIndexedPreflight(input),
            switchRole,
          ),
        settleStrategyIndexedPreflight: (input) =>
          workerTransaction(
            worker,
            () => indexed.settleStrategyIndexedPreflight(input),
            switchRole,
          ),
      },
      provider: {
        check: async (input) => ({
          outcome: "answered",
          suggestions: [input.requestedValue],
          creditsUsedMilli: null,
          retryAfterMs: null,
        }),
      },
      newClaimToken: randomUUID,
      now: () => performance.now(),
      wait: (milliseconds) =>
        new Promise((done) => setTimeout(done, milliseconds)),
    },
  );
  if (checked.outcome !== "complete" || checked.checkedCount !== 1) {
    console.error(`Indexed preflight returned ${JSON.stringify(checked)}.`);
    fail();
  }
}

async function releaseSearchPacing(owner: Client): Promise<void> {
  await migratorTransaction(owner, async () => {
    await owner.query(
      `update app.sourcing_endpoint_call_gates
       set next_allowed_at=pg_catalog.clock_timestamp()-interval '1 second',
         cooldown_until=pg_catalog.clock_timestamp()-interval '1 second'
       where endpoint='search'`,
    );
    await owner.query(
      `update app.crust_token_rate_gate
       set next_allowed_at=pg_catalog.clock_timestamp()-interval '1 second',
         cooldown_until=pg_catalog.clock_timestamp()-interval '1 second'
       where singleton`,
    );
  });
}

function routedProfile(personId: number) {
  return {
    crustdata_person_id: personId,
    basic_profile: {
      headline: `Synthetic routed engineer ${personId}`,
      location: { city: "Toronto", country: "Canada", raw: "Toronto, Canada" },
      name: `Synthetic Routed Candidate ${personId}`,
    },
    education: { schools: [] },
    experience: {
      employment_details: {
        current: [
          {
            company_industries: ["Software"],
            is_primary: true,
            name: "Synthetic Systems",
            position_id: `routed-position-${personId}`,
            start_date: "2024-01",
            title: "Engineer",
          },
        ],
        past: [],
      },
    },
    social_handles: {
      professional_network_identifier: {
        profile_url: `https://www.linkedin.com/in/synthetic-routed-${personId}`,
      },
    },
  };
}

/**
 * A two-route Run through the production doors: per-route pool estimates are
 * frozen with the Run, each route is its own fenced Search and receipt, and a
 * person the first route already referenced is quarantined on the second.
 */
async function verifyRoutedRun(target: VerificationTarget): Promise<void> {
  const fixtureIds = ids();
  const switchRole = target.switchRuntimeRole;
  const owner = ownerClient(
    target.databaseUrl,
    "provena_sourcing_run_routes_observer",
  );
  const web = ownerClient(
    target.runtimeDatabaseUrl,
    "provena_sourcing_run_routes_web",
  );
  const worker = ownerClient(
    target.workerDatabaseUrl,
    "provena_sourcing_run_routes_worker",
  );
  const connected: Client[] = [];
  let fixtureOwned = false;
  let failed = false;
  let stage = "connect";
  try {
    for (const client of [owner, web, worker]) {
      await client.connect();
      connected.push(client);
    }
    stage = "create routed fixture";
    const fixture = await createFixture(owner, fixtureIds, routedFilters);
    fixtureOwned = true;
    stage = "activate routed Role";
    await activateFixtureForSourcing(web, worker, fixture, switchRole);

    stage = "estimate route pools";
    await releaseSearchPacing(owner);
    const probes = createStrategyPoolProbeRepository(queryExecutor(worker));
    const probedRoutes: string[] = [];
    const estimate = await estimateStrategyPoolSize(
      {
        actorAuthUserId: fixtureIds.authUserId,
        actorMemberId: fixtureIds.memberId,
        correlationId: randomUUID(),
        roleId: fixtureIds.roleId,
        strategyVersionId: fixture.ids.strategyVersionId,
      },
      {
        newClaimToken: randomUUID,
        provider: {
          probe: async (request) => {
            const recent = JSON.stringify(request.filters).includes(
              "recently_changed_jobs",
            );
            probedRoutes.push(recent ? "recent_mover" : "current_employment");
            return {
              creditsUsedMilli: 30,
              providerDispatched: true,
              providerErrorCode: null,
              providerOutcome: "accepted",
              providerRequestId: null,
              retryAfterMs: null,
              totalCount: recent ? 800 : 1_200,
              usageOutcome: "known",
            };
          },
        },
        sleep: () => releaseSearchPacing(owner),
        store: {
          admitStrategyPoolProbe: (input) =>
            workerTransaction(
              worker,
              () => probes.admitStrategyPoolProbe(input),
              switchRole,
            ),
          loadStrategyPoolProbeBasis: (input) =>
            workerTransaction(
              worker,
              () => probes.loadStrategyPoolProbeBasis(input),
              switchRole,
            ),
          settleStrategyPoolProbe: (input) =>
            workerTransaction(
              worker,
              () => probes.settleStrategyPoolProbe(input),
              switchRole,
            ),
        },
      },
    );
    if (
      estimate.outcome !== "estimated" ||
      estimate.totalCount !== 2_000 ||
      JSON.stringify(
        estimate.routes.map((route) => [
          route.routeId,
          route.outcome,
          route.totalCount,
        ]),
      ) !==
        JSON.stringify([
          ["current_employment", "estimated", 1_200],
          ["recent_mover", "estimated", 800],
        ]) ||
      probedRoutes.join() !== "current_employment,recent_mover"
    ) {
      console.error(
        `Routed pool estimate returned ${JSON.stringify(estimate)}.`,
      );
      fail();
    }

    stage = "start routed Run";
    await releaseSearchPacing(owner);
    const intent = await prepareIntent(web, fixture, switchRole);
    const plannedRoutes = intent.routesEnvelope.routes;
    if (
      JSON.stringify(
        plannedRoutes.map((route) => [
          route.ordinal,
          route.childId,
          route.limit,
        ]),
      ) !==
      JSON.stringify([
        [0, "current_employment", 180],
        [1, "recent_mover", 120],
      ])
    ) {
      console.error(
        `Routed intent planned ${JSON.stringify(intent.routesEnvelope)}.`,
      );
      fail();
    }
    const runRepository = createSourcingRunRepository(queryExecutor(web));
    const run = await webTransaction(
      web,
      () => runRepository.startSourcingRun(intent),
      switchRole,
    );
    if (run.outcome !== "created" || run.replayed) {
      console.error(`Routed Run request returned ${JSON.stringify(run)}.`);
      fail();
    }

    stage = "frozen routes";
    const frozen = await migratorTransaction(owner, () =>
      owner.query<Record<string, unknown>>(
        `select route_ordinal::integer as ordinal,child_id as "childId",
           sort,share_percent as share,requested_limit as limit,
           request_hash as "requestHash",
           probe_total_count::integer as "probeTotalCount",
           request_json ? 'post_processing' as "storesExclusions"
         from app.sourcing_run_routes where sourcing_run_id=$1::uuid
         order by route_ordinal`,
        [run.sourcingRunId],
      ),
    );
    const expectedFrozen = plannedRoutes.map((route, index) => ({
      ordinal: route.ordinal,
      childId: route.childId,
      sort: route.kind === "filtered" ? route.sort : null,
      share: route.share,
      limit: route.limit,
      requestHash: route.requestHash,
      probeTotalCount: index === 0 ? 1_200 : 800,
      storesExclusions: false,
    }));
    if (JSON.stringify(frozen.rows) !== JSON.stringify(expectedFrozen)) {
      console.error(`Frozen routes returned ${JSON.stringify(frozen.rows)}.`);
      fail();
    }

    stage = "register routed workflow";
    await migratorTransaction(owner, async () => {
      const published = await owner.query<{ readonly id: string }>(
        `update app.outbox_events
         set status='succeeded',published_at=pg_catalog.transaction_timestamp(),
           last_attempt_at=pg_catalog.transaction_timestamp()
         where id=$1::uuid and status='pending'
         returning id::text`,
        [run.outboxEventId],
      );
      if (published.rows[0]?.id !== run.outboxEventId) fail();
    });
    const search = createSourcingSearchRepository(queryExecutor(worker));
    const registration = await workerTransaction(
      worker,
      () =>
        search.registerSourcingRunWorkflow({
          correlationId: run.correlationId,
          expectedCompanyId: fixtureIds.companyId,
          expectedRoleId: fixtureIds.roleId,
          outboxEventId: run.outboxEventId,
          sourcingRunId: run.sourcingRunId,
          workflowRunId: `sourcing-run-routes:${run.jobRunId}`,
        }),
      switchRole,
    );
    if (registration.outcome !== "registered") fail();
    const plan = await workerTransaction(
      worker,
      () =>
        search.loadSourcingRunRoutePlan({
          correlationId: run.correlationId,
          expectedGeneration: 1,
          sourcingRunId: run.sourcingRunId,
        }),
      switchRole,
    );
    if (plan.outcome !== "ready" || plan.routeCount !== 2) {
      console.error(`Route plan returned ${JSON.stringify(plan)}.`);
      fail();
    }

    // Person 40003 is returned by both routes.
    const observedAt = new Date().toISOString();
    const routeProfiles = [
      [40_001, 40_002, 40_003],
      [40_003, 40_004, 40_005],
    ] as const;
    for (const [routeOrdinal, personIds] of routeProfiles.entries()) {
      stage = `retrieve route ${routeOrdinal}`;
      await releaseSearchPacing(owner);
      const plannedRoute = plannedRoutes[routeOrdinal];
      const reserved = await workerTransaction(
        worker,
        () =>
          search.reserveSourcingSearchAttempt({
            correlationId: run.correlationId,
            expectedGeneration: 1,
            routeOrdinal,
            sourcingRunId: run.sourcingRunId,
          }),
        switchRole,
      );
      if (
        reserved.outcome !== "reserved" ||
        reserved.attemptNumber !== 1 ||
        reserved.fence.routeOrdinal !== routeOrdinal ||
        reserved.request.limit !== plannedRoute?.limit ||
        reserved.requestHash !== plannedRoute.requestHash
      ) {
        console.error(
          `Route ${routeOrdinal} reservation returned ${JSON.stringify(reserved)}.`,
        );
        fail();
      }
      const calling = await workerTransaction(
        worker,
        () =>
          search.markSourcingSearchAttemptCalling({
            correlationId: run.correlationId,
            fence: reserved.fence,
          }),
        switchRole,
      );
      if (calling.outcome !== "calling") fail();
      const normalized = await normalizeProfessionalSearchReceiptRows(
        personIds.map(routedProfile),
        { observedAt },
      );
      if (normalized.accepted.length !== 3) fail();
      const settled = await workerTransaction(
        worker,
        () =>
          search.settleSourcingSearchAttempt({
            correlationId: run.correlationId,
            fence: reserved.fence,
            result: {
              dispatched: true,
              metadata: {
                creditsUsedMilli: 90,
                privateRequestId: `synthetic-route-request-${routeOrdinal}`,
                rateRemaining: 29,
                retryAfterMs: null,
              },
              outcome: "accepted",
              value: {
                apiVersion: "2025-11-01",
                cursorState: "provider_exhausted",
                nextCursor: null,
                observedAt,
                profiles: normalized.accepted,
                quarantines: normalized.quarantined,
                responseBytes: 1_024,
                responseChecksum: (routeOrdinal === 0 ? "a" : "b").repeat(64),
                returnedCount: 3,
                schemaVersion: 1,
                totalCount: routeOrdinal === 0 ? 1_200 : 800,
              },
            },
          }),
        switchRole,
      );
      if (settled.outcome !== "receipt_stored") {
        console.error(
          `Route ${routeOrdinal} settlement returned ${JSON.stringify(settled)}.`,
        );
        fail();
      }
      const ingested = await workerTransaction(
        worker,
        () =>
          search.ingestSourcingSearchReceiptChunk({
            correlationId: run.correlationId,
            expectedGeneration: 1,
            maximumRows: 50,
            routeOrdinal,
            sourcingRunId: run.sourcingRunId,
          }),
        switchRole,
      );
      if (ingested.outcome !== "completed") {
        console.error(
          `Route ${routeOrdinal} ingestion returned ${JSON.stringify(ingested)}.`,
        );
        fail();
      }
      const finished = await workerTransaction(
        worker,
        () =>
          search.finishSourcingRunRouteRetrieval({
            correlationId: run.correlationId,
            expectedGeneration: 1,
            sourcingRunId: run.sourcingRunId,
          }),
        switchRole,
      );
      if (
        routeOrdinal === 0
          ? finished.outcome !== "incomplete"
          : finished.outcome !== "evaluating" ||
            finished.completedRouteCount !== 2 ||
            finished.failedRouteCount !== 0
      ) {
        console.error(
          `Route ${routeOrdinal} retrieval finish returned ${JSON.stringify(finished)}.`,
        );
        fail();
      }
    }

    stage = "routed persistence evidence";
    const persisted = await migratorTransaction(owner, () =>
      owner.query<Record<string, unknown>>(
        `select
           (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
              route_ordinal,idempotency_key) order by route_ordinal)
            from app.sourcing_provider_attempts
            where sourcing_run_id=$1::uuid) as attempts,
           (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
              route_ordinal,returned_count) order by route_ordinal)
            from app.sourcing_search_receipts
            where sourcing_run_id=$1::uuid and selected_for_ingestion) as receipts,
           (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
              grouped.route_ordinal,grouped.reference_count)
              order by grouped.route_ordinal)
            from (
              select route_ordinal,pg_catalog.count(*)::integer as reference_count
              from app.sourcing_search_profile_references
              where sourcing_run_id=$1::uuid group by route_ordinal
            ) grouped) as "references",
           (select pg_catalog.count(*)::integer
            from app.sourcing_search_receipt_rows
            where sourcing_run_id=$1::uuid and state='quarantined'
              and quarantine_reason='duplicate_across_routes') as "crossRouteDuplicates",
           (select status::text from app.sourcing_runs where id=$1::uuid) as status`,
        [run.sourcingRunId],
      ),
    );
    const expectedPersisted = {
      attempts: [
        [0, `search:${run.sourcingRunId}:1:1`],
        [1, `search:${run.sourcingRunId}:1:r1:1`],
      ],
      receipts: [
        [0, 3],
        [1, 3],
      ],
      references: [
        [0, 3],
        [1, 2],
      ],
      crossRouteDuplicates: 1,
      status: "evaluating",
    };
    if (
      JSON.stringify(persisted.rows[0]) !== JSON.stringify(expectedPersisted)
    ) {
      console.error(
        `Routed persistence evidence returned ${JSON.stringify(persisted.rows[0])}.`,
      );
      fail();
    }

    stage = "routed progress read";
    const routeRead = createSourcingRunRoutesRepository(queryExecutor(web));
    const progress = await webTransaction(
      web,
      () =>
        routeRead.loadSourcingRunRoutes({
          actorAuthUserId: fixtureIds.authUserId,
          actorMemberId: fixtureIds.memberId,
          roleId: fixtureIds.roleId,
          sourcingRunId: run.sourcingRunId,
        }),
      switchRole,
    );
    const observed =
      progress.outcome === "available"
        ? progress.routes.map((route) => [
            route.ordinal,
            route.childId,
            route.sort,
            route.requestedLimit,
            route.probeTotalCount,
            route.searchState,
            route.returnedCount,
            route.ingestedCount,
            route.duplicateAcrossRoutesCount,
          ])
        : null;
    if (
      JSON.stringify(observed) !==
      JSON.stringify([
        [
          0,
          "current_employment",
          "profile_updated",
          180,
          1_200,
          "succeeded",
          3,
          3,
          0,
        ],
        [1, "recent_mover", "role_started", 120, 800, "succeeded", 3, 2, 1],
      ])
    ) {
      console.error(
        `Routed progress read returned ${JSON.stringify(progress)}.`,
      );
      fail();
    }
    if (!(await target.verify())) fail();
  } catch (error) {
    console.error(
      `Sourcing Run routes stage failed: ${stage} (${error instanceof Error ? error.message : "unknown error"}).`,
    );
    failed = true;
  } finally {
    if (fixtureOwned) {
      await removeFixture(owner, fixtureIds).catch(() => (failed = true));
    }
    await Promise.all(
      connected.map((client) => client.end().catch(() => (failed = true))),
    );
  }
  if (failed) fail();
}

/**
 * A company-first route through the production doors: the Run freezes the
 * compiled Company Search, one fenced company call freezes the cohort, and
 * only a resolved cohort binds that route's person Search. An empty cohort
 * settles the route as failed without any person Search.
 */
async function verifyCompanyCohortRun(
  target: VerificationTarget,
  companyCount: 0 | 2,
): Promise<void> {
  const fixtureIds = ids();
  const switchRole = target.switchRuntimeRole;
  const owner = ownerClient(
    target.databaseUrl,
    "provena_sourcing_run_cohort_observer",
  );
  const web = ownerClient(
    target.runtimeDatabaseUrl,
    "provena_sourcing_run_cohort_web",
  );
  const worker = ownerClient(
    target.workerDatabaseUrl,
    "provena_sourcing_run_cohort_worker",
  );
  const connected: Client[] = [];
  let fixtureOwned = false;
  let failed = false;
  let stage = "connect";
  const providerCompanyIds = [920_002, 920_001].slice(0, companyCount);
  try {
    for (const client of [owner, web, worker]) {
      await client.connect();
      connected.push(client);
    }
    stage = "create cohort fixture";
    const fixture = await createFixture(owner, fixtureIds, cohortFilters);
    fixtureOwned = true;
    stage = "activate cohort Role";
    await activateFixtureForSourcing(web, worker, fixture, switchRole);
    stage = "install company admission proof";
    await migratorTransaction(owner, async () => {
      const observedAt = new Date();
      await owner.query(
        `update app.provider_connections
         set config_json=config_json||pg_catalog.jsonb_build_object(
           'employerFactsAdmissionV1',$1::jsonb)
         where provider='crust' and scope_type='global' and scope_key='global'`,
        [
          JSON.stringify({
            apiVersion: "2025-11-01",
            creditsRemaining: 100,
            enrich: null,
            expiresAt: new Date(observedAt.valueOf() + 600_000).toISOString(),
            observedAt: observedAt.toISOString(),
            schemaVersion: 1,
            search: {
              effectiveRateLimitRpm: 30,
              endpointGranted: true,
              responseFields: [
                "companies.crustdata_company_id",
                "companies.basic_info.name",
                "companies.headcount.total",
                "companies.headcount.growth_percent.1m",
                "companies.headcount.growth_percent.3m",
                "companies.headcount.growth_percent.6m",
                "companies.headcount.growth_percent.12m",
                "companies.funding.last_round_type",
                "companies.funding.last_fundraise_date",
                "companies.revenue.acquisition_status",
              ],
            },
            tokenLimitRpm: 120,
          }),
        ],
      );
    });

    stage = "start cohort Run";
    await releaseSearchPacing(owner);
    const intent = await prepareIntent(web, fixture, switchRole);
    const plannedCohort = intent.routesEnvelope.routes[1];
    if (
      plannedCohort?.kind !== "company_cohort" ||
      plannedCohort.cohort === null ||
      plannedCohort.cohort.companyRequest.limit !== 2 ||
      JSON.stringify(plannedCohort.request).includes("company_id")
    ) {
      console.error(
        `Cohort intent planned ${JSON.stringify(intent.routesEnvelope)}.`,
      );
      fail();
    }
    const runRepository = createSourcingRunRepository(queryExecutor(web));
    const run = await webTransaction(
      web,
      () => runRepository.startSourcingRun(intent),
      switchRole,
    );
    if (run.outcome !== "created" || run.replayed) fail();

    stage = "frozen cohort route";
    const frozen = await migratorTransaction(owner, () =>
      owner.query<Record<string, unknown>>(
        `select route_row.kind,
           route_row.company_limit as "companyLimit",
           route_row.company_request_hash as "companyRequestHash",
           route_row.company_max_credits_milli::integer as "companyMaxCredits",
           job_row.company_cohort_maximum_milli_credits::integer as "runCeiling"
         from app.sourcing_run_routes route_row
         join app.sourcing_run_jobs job_row
           on job_row.sourcing_run_id=route_row.sourcing_run_id
         where route_row.sourcing_run_id=$1::uuid and route_row.route_ordinal=1`,
        [run.sourcingRunId],
      ),
    );
    if (
      JSON.stringify(frozen.rows[0]) !==
      JSON.stringify({
        kind: "company_cohort",
        companyLimit: 2,
        companyRequestHash: plannedCohort.cohort.companyRequestHash,
        companyMaxCredits: 60,
        runCeiling: 60,
      })
    ) {
      console.error(
        `Frozen cohort route returned ${JSON.stringify(frozen.rows)}.`,
      );
      fail();
    }

    stage = "register cohort workflow";
    await migratorTransaction(owner, async () => {
      const published = await owner.query<{ readonly id: string }>(
        `update app.outbox_events
         set status='succeeded',published_at=pg_catalog.transaction_timestamp(),
           last_attempt_at=pg_catalog.transaction_timestamp()
         where id=$1::uuid and status='pending'
         returning id::text`,
        [run.outboxEventId],
      );
      if (published.rows[0]?.id !== run.outboxEventId) fail();
    });
    const search = createSourcingSearchRepository(queryExecutor(worker));
    const registration = await workerTransaction(
      worker,
      () =>
        search.registerSourcingRunWorkflow({
          correlationId: run.correlationId,
          expectedCompanyId: fixtureIds.companyId,
          expectedRoleId: fixtureIds.roleId,
          outboxEventId: run.outboxEventId,
          sourcingRunId: run.sourcingRunId,
          workflowRunId: `sourcing-run-cohort:${run.jobRunId}`,
        }),
      switchRole,
    );
    if (registration.outcome !== "registered") fail();
    const plan = await workerTransaction(
      worker,
      () =>
        search.loadSourcingRunRoutePlan({
          correlationId: run.correlationId,
          expectedGeneration: 1,
          sourcingRunId: run.sourcingRunId,
        }),
      switchRole,
    );
    if (
      plan.outcome !== "ready" ||
      plan.routeCount !== 2 ||
      plan.cohortRouteOrdinals.join() !== "1"
    ) {
      console.error(`Cohort route plan returned ${JSON.stringify(plan)}.`);
      fail();
    }

    const observedAt = new Date().toISOString();
    const retrieve = async (routeOrdinal: number, personIds: number[]) => {
      await releaseSearchPacing(owner);
      const reserved = await workerTransaction(
        worker,
        () =>
          search.reserveSourcingSearchAttempt({
            correlationId: run.correlationId,
            expectedGeneration: 1,
            routeOrdinal,
            sourcingRunId: run.sourcingRunId,
          }),
        switchRole,
      );
      if (reserved.outcome !== "reserved") {
        console.error(
          `Route ${routeOrdinal} reservation returned ${JSON.stringify(reserved)}.`,
        );
        fail();
      }
      const calling = await workerTransaction(
        worker,
        () =>
          search.markSourcingSearchAttemptCalling({
            correlationId: run.correlationId,
            fence: reserved.fence,
          }),
        switchRole,
      );
      if (calling.outcome !== "calling") fail();
      const normalized = await normalizeProfessionalSearchReceiptRows(
        personIds.map(routedProfile),
        { observedAt },
      );
      const settled = await workerTransaction(
        worker,
        () =>
          search.settleSourcingSearchAttempt({
            correlationId: run.correlationId,
            fence: reserved.fence,
            result: {
              dispatched: true,
              metadata: {
                creditsUsedMilli: 30 * personIds.length,
                privateRequestId: `synthetic-cohort-request-${routeOrdinal}`,
                rateRemaining: 29,
                retryAfterMs: null,
              },
              outcome: "accepted",
              value: {
                apiVersion: "2025-11-01",
                cursorState: "provider_exhausted",
                nextCursor: null,
                observedAt,
                profiles: normalized.accepted,
                quarantines: normalized.quarantined,
                responseBytes: 1_024,
                responseChecksum: (routeOrdinal === 0 ? "c" : "d").repeat(64),
                returnedCount: personIds.length,
                schemaVersion: 1,
                totalCount: personIds.length,
              },
            },
          }),
        switchRole,
      );
      if (settled.outcome !== "receipt_stored") fail();
      const ingested = await workerTransaction(
        worker,
        () =>
          search.ingestSourcingSearchReceiptChunk({
            correlationId: run.correlationId,
            expectedGeneration: 1,
            maximumRows: 50,
            routeOrdinal,
            sourcingRunId: run.sourcingRunId,
          }),
        switchRole,
      );
      if (ingested.outcome !== "completed") fail();
      return reserved;
    };

    stage = "retrieve filtered route";
    await retrieve(0, [41_001, 41_002, 41_003]);

    stage = "resolve company cohort";
    await releaseSearchPacing(owner);
    await migratorTransaction(owner, async () => {
      await owner.query(
        `update app.sourcing_endpoint_call_gates
         set next_allowed_at=pg_catalog.clock_timestamp()-interval '1 second',
           cooldown_until=pg_catalog.clock_timestamp()-interval '1 second'
         where endpoint='company'`,
      );
    });
    const cohorts = createCompanyCohortRepository(queryExecutor(worker));
    const companySearches: unknown[] = [];
    const provider: CompanyCohortSearchPort = {
      provider: "crust",
      searchCompanyCohort: async (request) => {
        companySearches.push(request);
        return {
          dispatched: true,
          metadata: {
            creditsUsedMilli: 30 * companyCount,
            privateRequestId: "synthetic-company-cohort-request",
            rateRemaining: 29,
            retryAfterMs: null,
          },
          outcome: "accepted",
          value: {
            observations: providerCompanyIds.map(
              (providerCompanyId, index) => ({
                acquisitionStatus: null,
                companyName: `Synthetic Competitor ${index + 1}`,
                headcountGrowth12mBp: null,
                headcountGrowth1mBp: null,
                headcountGrowth3mBp: null,
                headcountGrowth6mBp: -1_100,
                headcountTotal: 400 - index,
                lastFundingRoundType: null,
                lastFundraiseOn: null,
                providerCompanyId,
              }),
            ),
            responseBytes: 512,
            responseChecksum: "e".repeat(64),
            totalCount: companyCount,
          },
        };
      },
    };
    const resolved = await resolveCompanyCohort(
      {
        provider,
        store: {
          admitCompanyCohortCall: (input) =>
            workerTransaction(
              worker,
              () => cohorts.admitCompanyCohortCall(input),
              switchRole,
            ),
          refuseCompanyCohortRoute: (input) =>
            workerTransaction(
              worker,
              () => cohorts.refuseCompanyCohortRoute(input),
              switchRole,
            ),
          settleCompanyCohortCall: (input) =>
            workerTransaction(
              worker,
              () => cohorts.settleCompanyCohortCall(input),
              switchRole,
            ),
        },
      },
      {
        correlationId: run.correlationId,
        expectedGeneration: 1,
        routeOrdinal: 1,
        sourcingRunId: run.sourcingRunId,
      },
      { now: () => new Date() },
    );
    if (
      companySearches.length !== 1 ||
      JSON.stringify(companySearches[0]) !==
        JSON.stringify(plannedCohort.cohort.companyRequest) ||
      resolved.outcome !== "settled" ||
      resolved.cohortOutcome !== (companyCount === 0 ? "empty" : "resolved") ||
      resolved.companyCount !== companyCount
    ) {
      console.error(
        `Company cohort resolution returned ${JSON.stringify(resolved)}.`,
      );
      fail();
    }

    stage = "cohort route person Search";
    if (companyCount > 0) {
      const reserved = await retrieve(1, [41_003, 41_004]);
      const cohortRow = await migratorTransaction(owner, () =>
        owner.query<{ personRequestHash: string }>(
          `select person_request_hash as "personRequestHash"
           from app.sourcing_run_route_cohorts
           where sourcing_run_id=$1::uuid and route_ordinal=1`,
          [run.sourcingRunId],
        ),
      );
      const cohortCondition = reserved.request.filters.conditions.at(-1);
      if (
        reserved.requestHash !== cohortRow.rows[0]?.personRequestHash ||
        !isDeepStrictEqual(cohortCondition, {
          conditions: [
            {
              field: "experience.employment_details.past.company_id",
              type: "in",
              value: [920_001, 920_002],
            },
            {
              field: "experience.employment_details.end_date",
              type: "=>",
              value:
                cohortCondition !== undefined && "conditions" in cohortCondition
                  ? (cohortCondition.conditions[1] as { value: string }).value
                  : null,
            },
          ],
          op: "and",
        }) ||
        !/^\d{4}-\d{2}-\d{2}$/u.test(
          (cohortCondition as unknown as { conditions: { value: string }[] })
            .conditions[1]!.value,
        )
      ) {
        console.error(
          `Cohort person request returned ${JSON.stringify(reserved.request.filters)}.`,
        );
        fail();
      }
    } else {
      await releaseSearchPacing(owner);
      const refused = await workerTransaction(
        worker,
        () =>
          search.reserveSourcingSearchAttempt({
            correlationId: run.correlationId,
            expectedGeneration: 1,
            routeOrdinal: 1,
            sourcingRunId: run.sourcingRunId,
          }),
        switchRole,
      );
      if (refused.outcome !== "stale") {
        console.error(
          `An empty cohort route reservation returned ${JSON.stringify(refused)}.`,
        );
        fail();
      }
    }

    stage = "finish cohort retrieval";
    const finished = await workerTransaction(
      worker,
      () =>
        search.finishSourcingRunRouteRetrieval({
          correlationId: run.correlationId,
          expectedGeneration: 1,
          sourcingRunId: run.sourcingRunId,
        }),
      switchRole,
    );
    if (
      finished.outcome !== "evaluating" ||
      finished.completedRouteCount !== (companyCount === 0 ? 1 : 2) ||
      finished.failedRouteCount !== (companyCount === 0 ? 1 : 0)
    ) {
      console.error(
        `Cohort retrieval finish returned ${JSON.stringify(finished)}.`,
      );
      fail();
    }

    stage = "cohort persistence evidence";
    const persisted = await migratorTransaction(owner, () =>
      owner.query<Record<string, unknown>>(
        `select
           (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
              work_kind,endpoint,route_ordinal,idempotency_key,max_credits_milli,
              state) order by endpoint,route_ordinal)
            from app.sourcing_provider_attempts
            where sourcing_run_id=$1::uuid) as attempts,
           (select pg_catalog.jsonb_build_array(outcome,company_count,
              provider_total_count,person_request_json is not null)
            from app.sourcing_run_route_cohorts
            where sourcing_run_id=$1::uuid) as cohort`,
        [run.sourcingRunId],
      ),
    );
    const searchAttempts = [
      [
        "sourcing_run",
        "search",
        0,
        `search:${run.sourcingRunId}:1:1`,
        5_400,
        "succeeded",
      ],
      ...(companyCount === 0
        ? []
        : [
            [
              "sourcing_run",
              "search",
              1,
              `search:${run.sourcingRunId}:1:r1:1`,
              3_600,
              "succeeded",
            ],
          ]),
    ];
    const expectedPersisted = {
      attempts: [
        [
          "company_cohort",
          "company",
          1,
          `company-cohort:${run.sourcingRunId}:1:r1:1`,
          60,
          "succeeded",
        ],
        ...searchAttempts,
      ],
      cohort: [
        companyCount === 0 ? "empty" : "resolved",
        companyCount,
        companyCount,
        companyCount > 0,
      ],
    };
    if (
      JSON.stringify(persisted.rows[0]) !== JSON.stringify(expectedPersisted)
    ) {
      console.error(
        `Cohort persistence evidence returned ${JSON.stringify(persisted.rows[0])}.`,
      );
      fail();
    }

    stage = "cohort progress read";
    const routeRead = createSourcingRunRoutesRepository(queryExecutor(web));
    const progress = await webTransaction(
      web,
      () =>
        routeRead.loadSourcingRunRoutes({
          actorAuthUserId: fixtureIds.authUserId,
          actorMemberId: fixtureIds.memberId,
          roleId: fixtureIds.roleId,
          sourcingRunId: run.sourcingRunId,
        }),
      switchRole,
    );
    const cohortRoute =
      progress.outcome === "available" ? progress.routes[1] : undefined;
    if (
      cohortRoute?.kind !== "company_cohort" ||
      JSON.stringify(cohortRoute.cohortPlan) !==
        JSON.stringify({
          employment: "recently_left",
          leftWithinMonths: 12,
          companyLimit: 2,
        }) ||
      cohortRoute.cohort?.outcome !==
        (companyCount === 0 ? "empty" : "resolved") ||
      JSON.stringify(
        cohortRoute.cohort.companies.map((company) => company.companyName),
      ) !==
        JSON.stringify(
          providerCompanyIds.map(
            (_, index) => `Synthetic Competitor ${index + 1}`,
          ),
        ) ||
      cohortRoute.searchState !==
        (companyCount === 0 ? "refused" : "succeeded") ||
      JSON.stringify(progress).includes("92000")
    ) {
      console.error(
        `Cohort progress read returned ${JSON.stringify(progress)}.`,
      );
      fail();
    }
    if (!(await target.verify())) fail();
  } catch (error) {
    console.error(
      `Company cohort Run (${companyCount} companies) stage failed: ${stage} (${error instanceof Error ? error.message : "unknown error"}).`,
    );
    failed = true;
  } finally {
    if (fixtureOwned) {
      await removeFixture(owner, fixtureIds).catch(() => (failed = true));
    }
    await Promise.all(
      connected.map((client) => client.end().catch(() => (failed = true))),
    );
  }
  if (failed) fail();
}

export async function runLocalSourcingRunConcurrencyCli(
  arguments_: readonly string[],
): Promise<number> {
  const surfaceOnly = arguments_[0] === "--surface";
  const target = await verificationTarget(
    surfaceOnly ? arguments_.slice(1) : arguments_,
  );
  if (target === null) {
    console.error(
      "Usage: pnpm test:sourcing-run-foundation [--database-url=<isolated-loopback-url>]",
    );
    return 2;
  }
  try {
    if (surfaceOnly) {
      // The surface verifier names its own refusing stage; these name the
      // isolated target checks around it, which otherwise failed silently.
      let targetStage: SourcingSurfaceStage | null = "target-preflight";
      try {
        if (!(await target.verify())) fail();
        targetStage = null;
        await verifySourcingSurfaceConcurrency(target.databaseUrl);
        targetStage = "target-postflight";
        if (!(await target.verify())) fail();
      } catch (caught) {
        if (targetStage !== null)
          console.error(
            formatSourcingSurfaceFailure(
              targetStage,
              describeCaughtDiagnostic(caught),
            ),
          );
        throw caught;
      } finally {
        if (!target.dispose()) {
          console.error(formatSourcingSurfaceFailure("target-dispose", null));
          fail();
        }
      }
    } else {
      try {
        await verify(target);
        await verifyRoutedRun(target);
        await verifyCompanyCohortRun(target, 2);
        await verifyCompanyCohortRun(target, 0);
      } finally {
        if (!target.dispose()) fail();
      }
    }
    console.log(
      surfaceOnly
        ? "Local Sourcing surface concurrency verification passed."
        : "Local Sourcing Run concurrency verification passed.",
    );
    return 0;
  } catch {
    console.error(failureMessage);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runLocalSourcingRunConcurrencyCli(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
  );
}
