import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import {
  assessStrategyExecutionReadiness,
  crustContactCapabilityFields,
  crustKnownResponseFields,
  crustSearchCapabilityFields,
  prepareSourcingRunRequest,
  projectCrustCapabilityDiscoveryObservation,
  type PreparedSourcingRunIntent,
  type StrategyIndexedValueCheck,
} from "@provena/application";
import { FakeCrustCapabilityDiscovery } from "@provena/testkit/crust-capability-discovery-fake";
import { Client } from "pg";

import {
  createSourcingRunRepository,
  type SourcingRunQueryExecutor,
} from "../../packages/database/src/sourcing-run-repository.js";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";
import { localWebDatabaseUrl } from "./environment.js";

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
  schemaVersion: 2,
});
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
          fields: { disabled: [], enabled: [...crustSearchCapabilityFields] },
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
): Promise<Fixture> {
  const observation = await capabilityObservation();
  let fixtureStage = "base rows";
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users(id) values($1::uuid)", [
      fixtureIds.authUserId,
    ]);
    await owner.query("set local role provena_migrator");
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
    fixtureStage = "activate V7 prompt";
    await owner.query(
      `update app.ai_prompt_versions
       set retired_at=pg_catalog.transaction_timestamp()
       where id='a4000000-0000-4000-8000-00000000000a'::uuid
         and capability='strategy_generation'
         and activated_at is not null and retired_at is null`,
    );
    const activatedPrompt = await owner.query<{ readonly id: string }>(
      `update app.ai_prompt_versions
       set activated_at=pg_catalog.transaction_timestamp()
       where id='a4000000-0000-4000-8000-00000000000b'::uuid
         and capability='strategy_generation'
         and version_number=7 and activated_at is null and retired_at is null
       returning id::text`,
    );
    if (activatedPrompt.rows.length !== 1) fail();

    fixtureStage = "compute generated checksums";
    const checksumResult = await owner.query<{
      readonly content_checksum: string;
      readonly grounding_checksum: string;
      readonly source_checksum: string;
    }>(
      `select private.strategy_content_checksum($1::jsonb,$2::jsonb)
         as content_checksum,
       private.strategy_grounding_checksum(
         pg_catalog.jsonb_build_object(
           'schemaVersion',1,
           'entries',pg_catalog.jsonb_build_array(
             pg_catalog.jsonb_build_object(
               'block','filters','itemKey','current_title',
               'sources',pg_catalog.jsonb_build_array(
                 pg_catalog.jsonb_build_object(
                   'sourceKind','role_brain_item',
                   'sourceKey','role_source_001',
                   'contentChecksum',private.strategy_sha256($3::text)
                 )
               )
             ),
             pg_catalog.jsonb_build_object(
               'block','filters','itemKey','role_description',
               'sources',pg_catalog.jsonb_build_array(
                 pg_catalog.jsonb_build_object(
                   'sourceKind','role_brain_item',
                   'sourceKey','role_source_001',
                   'contentChecksum',private.strategy_sha256($3::text)
                 )
               )
             ),
             pg_catalog.jsonb_build_object(
               'block','criteria','itemKey','relevant_experience',
               'sources',pg_catalog.jsonb_build_array(
                 pg_catalog.jsonb_build_object(
                   'sourceKind','role_brain_item',
                   'sourceKey','role_source_001',
                   'contentChecksum',private.strategy_sha256($3::text)
                 )
               )
             )
           )
         )
       ) as grounding_checksum,
       private.strategy_sha256($3::text) as source_checksum`,
      [JSON.stringify(filters), JSON.stringify(criteria), sourceText],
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
      content: { criteria, filters },
      grounding: {
        entries: [
          {
            block: "filters",
            itemKey: "current_title",
            sources: [
              {
                contentChecksum: checksums.source_checksum,
                sourceKey: "role_source_001",
                sourceKind: "role_brain_item",
              },
            ],
          },
          {
            block: "filters",
            itemKey: "role_description",
            sources: [
              {
                contentChecksum: checksums.source_checksum,
                sourceKey: "role_source_001",
                sourceKind: "role_brain_item",
              },
            ],
          },
          {
            block: "criteria",
            itemKey: "relevant_experience",
            sources: [
              {
                contentChecksum: checksums.source_checksum,
                sourceKey: "role_source_001",
                sourceKind: "role_brain_item",
              },
            ],
          },
        ],
        schemaVersion: 1,
      },
      schemaVersion: 1,
    };
    const generatedValidation = await owner.query<{
      readonly content_valid: boolean;
      readonly grounding_valid: boolean;
    }>(
      `select private.strategy_supported_content_is_valid(
         $1::jsonb,$2::jsonb,2,1,
         'crust-person-search-2025-11-01.strategy-filters-v2'
       ) as content_valid,
       private.strategy_grounding_v1_is_valid(
         $3::jsonb,$1::jsonb,$2::jsonb
       ) as grounding_valid`,
      [
        JSON.stringify(filters),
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
  if (
    readiness.outcome !== "supported" &&
    readiness.outcome !== "value_check_required"
  ) {
    fail();
  }
  const indexedValueChecks: readonly StrategyIndexedValueCheck[] =
    readiness.outcome === "value_check_required"
      ? readiness.checks.map((check) =>
          Object.freeze({ ...check, status: "exact" as const }),
        )
      : preparation.indexedValueChecks;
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
      strategyFeedbackReviewId: null,
    },
    preparation: Object.freeze({
      ...preparation,
      executionPolicy: Object.freeze({
        outcome: "available" as const,
        scoringCostPolicyId: "synthetic-concurrency-scoring-v1",
        scoringMaximumMilliCredits: 42_000,
      }),
      indexedValueChecks: Object.freeze([...indexedValueChecks]),
    }),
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
  let ownerConnected = false;
  let firstConnected = false;
  let secondConnected = false;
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
    stage = "create fixture";
    const fixture = await createFixture(owner, fixtureIds);
    fixtureOwned = true;

    stage = "load activation base";
    const runtimeRepository = createSourcingRunRepository(queryExecutor(first));
    const beforeActivation = await webTransaction(
      first,
      () =>
        runtimeRepository.loadSourcingRunPreparation({
          actorAuthUserId: fixtureIds.authUserId,
          actorMemberId: fixtureIds.memberId,
          roleId: fixtureIds.roleId,
        }),
      target.switchRuntimeRole,
    );
    if (beforeActivation.outcome !== "loaded") {
      console.error(
        `Sourcing Run activation-base load returned ${beforeActivation.outcome}.`,
      );
      fail();
    }
    stage = "activate";
    const activated = await webTransaction(
      first,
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
      target.switchRuntimeRole,
    );
    if (activated.outcome !== "activated" || activated.replayed) fail();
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
    stage = "final evidence";
    exactEvidence(await evidence(owner, fixtureIds), {
      active_count: 1,
      audit_count: 2,
      idempotency_count: 2,
      job_count: 1,
      outbox_count: 1,
      run_count: 1,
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
    ]);
    if (!target.dispose()) failed = true;
  }
  if (failed) fail();
}

export async function runLocalSourcingRunConcurrencyCli(
  arguments_: readonly string[],
): Promise<number> {
  const target = await verificationTarget(arguments_);
  if (target === null) {
    console.error(
      "Usage: pnpm test:sourcing-run-foundation [--database-url=<isolated-loopback-url>]",
    );
    return 2;
  }
  try {
    await verify(target);
    console.log("Local Sourcing Run concurrency verification passed.");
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
