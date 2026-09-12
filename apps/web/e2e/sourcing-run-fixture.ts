import { randomUUID } from "node:crypto";

import {
  crustContactCapabilityFields,
  crustKnownResponseFields,
  crustSearchCapabilityFields,
  projectCrustCapabilityDiscoveryObservation,
} from "@provena/application";
import { candidateSignalFlagKeys } from "@provena/contracts/browser";
import { FakeCrustCapabilityDiscovery } from "@provena/testkit/crust-capability-discovery-fake";
import { sourcingProfessionalProfileFixtures } from "@provena/testkit";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

const fixtureFailureMessage = "Synthetic sourcing Run fixture failed.";

const unknownSignalFlags = Object.freeze(
  Object.fromEntries(
    candidateSignalFlagKeys.map((key) => [key, "unknown" as const]),
  ),
);

export type SourcingRunFixtureEvidence = Readonly<{
  executeJobCount: number;
  executeOutboxCount: number;
  roleStatus: "active" | "archived" | "draft" | "paused";
  roleTimeZone: string;
  runCount: number;
}>;

export type SourcingResultEvidenceFixture = Readonly<{
  limitedName: string;
  ordinaryTierThreeName: string;
  runId: string;
  tierOneName: string;
}>;

export type CompletedSourcingRunFixture = Readonly<{
  completionRevisionId: string;
  countsChecksum: string;
}>;

export type StrategyFeedbackReviewFixtureEvidence = Readonly<{
  correlationId: string;
  inputCount: number;
  outboxEventId: string | null;
  reviewId: string;
  status: string;
}>;

function failFixture(): never {
  throw new Error(fixtureFailureMessage);
}

/**
 * Install one expiring, synthetic Search proof for this serial browser case.
 * The testkit adapter has no network implementation, so this cannot call Crust.
 */
export async function withSourcingRunCapabilityFixture<T>(
  operation: () => Promise<T>,
  options: Readonly<{ scoring?: boolean }> = {},
): Promise<T> {
  const connectionId = randomUUID();
  const owner = new Client({
    application_name: "provena_e2e_sourcing_run_capability",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  let connected = false;
  let ownsCrustTokenGate = false;
  let ownsEndpointGates = false;
  let promptLifecycles: {
    id: string;
    activated_at: Date | null;
    retired_at: Date | null;
  }[] = [];
  try {
    await owner.connect();
    connected = true;
    await owner.query("set role provena_migrator");
    const existing = await owner.query<{
      connectionCount: number;
      crustTokenGateCount: number;
      endpointGateCount: number;
    }>(
      `select
         (select count(*)::integer from app.provider_connections
          where provider='crust' and scope_type='global' and scope_key='global')
           as "connectionCount",
         (select count(*)::integer from app.crust_token_rate_gate)
           as "crustTokenGateCount",
         (select count(*)::integer from app.sourcing_endpoint_call_gates)
           as "endpointGateCount"`,
    );
    if (
      existing.rows[0]?.connectionCount !== 0 ||
      existing.rows[0].crustTokenGateCount !== 0 ||
      existing.rows[0].endpointGateCount !== 0
    ) {
      failFixture();
    }
    ownsCrustTokenGate = true;
    ownsEndpointGates = true;
    const promptIds = options.scoring
      ? [
          "a5080000-0000-4000-8000-000000000001",
          // New expansion and feedback requests need the Filters V3 prompt grammar.
          "a5120000-0000-4000-8000-000000000003",
          "a5130000-0000-4000-8000-000000000003",
        ]
      : ["a5130000-0000-4000-8000-000000000003"];
    const lifecycles = await owner.query<{
      id: string;
      activated_at: Date | null;
      retired_at: Date | null;
    }>(
      "select id::text,activated_at,retired_at from app.ai_prompt_versions where id=any($1::uuid[])",
      [promptIds],
    );
    promptLifecycles = lifecycles.rows;
    if (
      promptLifecycles.length !== promptIds.length ||
      promptLifecycles.some((row) => row.retired_at !== null)
    )
      failFixture();
    await owner.query(
      "update app.ai_prompt_versions set activated_at=coalesce(activated_at,now()) where id=any($1::uuid[])",
      [promptIds],
    );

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
            fields: {
              disabled: [],
              enabled: [...crustKnownResponseFields],
            },
            path: "/person/enrich",
            status: "enabled",
          },
          {
            effective_rate_limit_rpm: 10,
            fields: {
              disabled: [],
              enabled: [...crustContactCapabilityFields],
            },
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
      failFixture();
    }
    await owner.query(
      `insert into app.provider_connections(
         id,provider,scope_type,scope_key,display_name,status,connected_at,
         last_health_check_at,last_error_code,config_json,capabilities_json
       ) values(
         $1::uuid,'crust','global','global','Synthetic sourcing Run Crust',
         $2::app.connection_status,$3::timestamptz,$3::timestamptz,$4::text,
         $5::jsonb,'{}'::jsonb
       )`,
      [
        connectionId,
        observation.accountObservation.globalStatus,
        now.toISOString(),
        observation.accountObservation.globalErrorCode,
        JSON.stringify({
          contactEnrichmentAdmissionV1:
            observation.contactObservation.admissionProof,
          contactEnrichmentObservationV1: observation.contactObservation,
          crustAccountObservationV1: observation.accountObservation,
          sourcingProfileAdmissionV1: observation.profileAdmissionProof,
          sourcingSearchAdmissionV1: observation.searchAdmissionProof,
        }),
      ],
    );

    return await operation();
  } catch (error) {
    throw new Error(fixtureFailureMessage, { cause: error });
  } finally {
    if (connected) {
      try {
        // This runs only after acceptance assertions. Browser fixtures retain
        // their synthetic history; release the global test connection and restore
        // the prompt lifecycle without rewriting any accepted product evidence.
        await owner.query("reset role");
        await owner.query("begin");
        await owner.query("set local session_replication_role=replica");
        await owner.query("set local role provena_migrator");
        for (const prompt of promptLifecycles) {
          await owner.query(
            "update app.ai_prompt_versions set activated_at=$1::timestamptz,retired_at=$2::timestamptz where id=$3::uuid",
            [prompt.activated_at, prompt.retired_at, prompt.id],
          );
        }
        await owner.query(
          "delete from app.strategy_indexed_value_attempts where provider_connection_id=$1::uuid",
          [connectionId],
        );
        await owner.query(
          "delete from app.strategy_indexed_value_checks where provider_connection_id=$1::uuid",
          [connectionId],
        );
        if (ownsCrustTokenGate) {
          await owner.query(
            "delete from app.crust_token_rate_gate where singleton",
          );
        }
        if (ownsEndpointGates) {
          await owner.query(
            `delete from app.sourcing_endpoint_call_gates
             where permit_id is null`,
          );
        }
        await owner.query(
          "delete from app.provider_connections where id=$1::uuid",
          [connectionId],
        );
        const residue = await owner.query<{ count: string }>(
          `select (
             (select count(*) from app.provider_connections where id=$1::uuid) +
             (select count(*) from app.crust_token_rate_gate) +
             (select count(*) from app.sourcing_endpoint_call_gates)
           )::text as count`,
          [connectionId],
        );
        if (residue.rows[0]?.count !== "0") failFixture();
        await owner.query("commit");
      } finally {
        await owner.end().catch(() => undefined);
      }
    }
  }
}

export async function readSourcingRunFixtureEvidence(
  roleId: string,
): Promise<SourcingRunFixtureEvidence> {
  const owner = new Client({
    application_name: "provena_e2e_sourcing_run_evidence",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await owner.connect();
    await owner.query("begin transaction read only");
    await owner.query("set local role provena_migrator");
    const result = await owner.query<SourcingRunFixtureEvidence>(
      `select role_row.status::text as "roleStatus",
         role_row.time_zone as "roleTimeZone",
         (
           select pg_catalog.count(*)::integer from app.sourcing_runs run_row
           where run_row.role_id=role_row.id and run_row.source='crust_search'
         ) as "runCount",
         (
           select pg_catalog.count(*)::integer from app.job_runs job_row
           where job_row.job_type='execute-sourcing-run-v1'
             and job_row.subject_type='sourcing_run'
             and job_row.input_json->>'roleId'=role_row.id::text
         ) as "executeJobCount",
         (
           select pg_catalog.count(*)::integer from app.outbox_events event_row
           where event_row.event_type='provena/sourcing-run.execute.requested.v1'
             and event_row.payload_json->>'roleId'=role_row.id::text
         ) as "executeOutboxCount"
       from app.roles role_row where role_row.id=$1::uuid`,
      [roleId],
    );
    await owner.query("commit");
    const row = result.rows[0];
    if (row === undefined) failFixture();
    return Object.freeze(row);
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new Error(fixtureFailureMessage, { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }
}

/** Complete one synthetic first Run through the production reconciliation command. */
export async function completeSyntheticSourcingRun(
  roleId: string,
  runId: string,
): Promise<CompletedSourcingRunFixture> {
  const owner = new Client({
    application_name: "provena_e2e_complete_sourcing_run",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await owner.connect();
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    const reconciled = await owner.query<{ value: unknown }>(
      `select private.reconcile_sourcing_run(
         $1::uuid,$2::uuid
       ) as value`,
      [runId, randomUUID()],
    );
    if (reconciled.rows.length !== 1) failFixture();
    const completion = await owner.query<CompletedSourcingRunFixture>(
      `select id::text as "completionRevisionId",
         counts_checksum as "countsChecksum"
       from app.sourcing_run_completion_revisions
       where sourcing_run_id=$1::uuid and role_id=$2::uuid
       order by completion_revision desc limit 1`,
      [runId, roleId],
    );
    const result = completion.rows[0];
    if (result === undefined) failFixture();
    await owner.query("commit");
    return Object.freeze(result);
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new Error(fixtureFailureMessage, { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }
}

export async function readStrategyFeedbackReviewFixtureEvidence(
  roleId: string,
): Promise<StrategyFeedbackReviewFixtureEvidence | null> {
  const owner = new Client({
    application_name: "provena_e2e_strategy_feedback_review_evidence",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await owner.connect();
    await owner.query("begin transaction read only");
    await owner.query("set local role provena_migrator");
    const result = await owner.query<StrategyFeedbackReviewFixtureEvidence>(
      `select id::text as "reviewId",input_count::integer as "inputCount",
         correlation_id::text as "correlationId",
         outbox_event_id::text as "outboxEventId",status
       from app.strategy_feedback_reviews
       where role_id=$1::uuid order by created_at desc,id desc limit 1`,
      [roleId],
    );
    await owner.query("commit");
    return result.rows[0] === undefined ? null : Object.freeze(result.rows[0]);
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new Error(fixtureFailureMessage, { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }
}

/** Seed browser-only persisted score evidence with triggers/FKs disabled locally. */
export async function seedSourcingResultEvidence(
  roleId: string,
  runId: string,
): Promise<SourcingResultEvidenceFixture> {
  const owner = new Client({
    application_name: "provena_e2e_sourcing_result_evidence",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  const tierOneName = "Synthetic Profile Tier One";
  const limitedName = "Synthetic Limited Evidence Profile";
  const ordinaryTierThreeName = "Synthetic Ordinary Tier Three";
  // Signal rows use the seeded policy's arithmetic: baseline 25 plus met
  // weights, and known flags over eighteen in basis points rounded half up.
  const specs = [
    {
      limited: false,
      manual: false,
      name: tierOneName,
      profile: sourcingProfessionalProfileFixtures.strong,
      reason: "Strong persisted outbound evidence.",
      score: "92",
      signals: {
        coverageBp: 6111,
        flags: {
          between_jobs: "met",
          big_company_fully_vested: "not_met",
          employer_status_deleted: "not_met",
          founder_of_shutdown_company: "not_met",
          fully_vested: "not_met",
          management_drift: "not_met",
          post_cliff_window: "not_met",
          pre_cliff: "not_met",
          recently_left: "met",
          recently_started: "not_met",
          title_stagnation: "not_met",
        },
        score: 65,
      },
      tier: 1,
    },
    {
      limited: true,
      manual: true,
      name: limitedName,
      profile: sourcingProfessionalProfileFixtures.thin,
      reason: "Permission-limited evidence requires manual review.",
      score: "41",
      signals: { coverageBp: 0, flags: {}, score: 25 },
      tier: 3,
    },
    {
      limited: false,
      manual: false,
      name: ordinaryTierThreeName,
      profile: sourcingProfessionalProfileFixtures.weak,
      reason: "Persisted evidence produced an ordinary Tier 3 result.",
      score: "35",
      signals: {
        coverageBp: 1667,
        flags: {
          between_jobs: "not_met",
          recently_left: "not_met",
          recently_started: "met",
        },
        score: 0,
      },
      tier: 3,
    },
  ] as const;
  try {
    await owner.connect();
    await owner.query("begin");
    const run = await owner.query<{
      companyId: string;
      strategyVersionId: string;
    }>(
      `select role_row.company_id as "companyId",
         run_row.strategy_version_id as "strategyVersionId"
       from app.sourcing_runs run_row
       join app.roles role_row on role_row.id=run_row.role_id
       where run_row.id=$1::uuid and run_row.role_id=$2::uuid`,
      [runId, roleId],
    );
    const runRow = run.rows[0];
    if (runRow === undefined) failFixture();
    const criterion = await owner.query<{ id: string; key: string }>(
      `select id,criterion_key as key from app.strategy_criteria
       where strategy_version_id=$1::uuid order by ordinal limit 1`,
      [runRow.strategyVersionId],
    );
    const criterionRow = criterion.rows[0];
    if (criterionRow === undefined) failFixture();

    await owner.query("set local session_replication_role=replica");
    await owner.query("set local role provena_migrator");
    for (const [index, spec] of specs.entries()) {
      const personId = randomUUID();
      const profileId = randomUUID();
      const resultId = randomUUID();
      const candidacyId = randomUUID();
      const evaluationId = randomUUID();
      await owner.query(
        `insert into app.people(id,full_name,current_headline,current_company_name,current_title)
         values($1::uuid,$2::text,'Synthetic professional headline',
           'Synthetic Growth Systems','Senior SDR')`,
        [personId, spec.name],
      );
      await owner.query(
        `insert into app.person_profile_snapshots(
           id,person_id,profile_schema_version,full_name,current_headline,
           current_company_name,current_title,country_code,profile_json,
           content_checksum,observed_at,evidence_scope
         ) values(
           $1::uuid,$2::uuid,1,$3::text,'Synthetic professional headline',
           'Synthetic Growth Systems','Senior SDR','CA',$4::jsonb,
           $5::text,now(),'search'
         )`,
        [
          profileId,
          personId,
          spec.name,
          JSON.stringify(spec.profile),
          String(index + 1).repeat(64),
        ],
      );
      await owner.query(
        `insert into app.sourcing_run_results(
           id,sourcing_run_id,role_id,strategy_version_id,person_id,
           candidacy_id,profile_snapshot_id,provider_rank,is_net_new,
           eligibility,exclusion_reason,review_disposition
         ) values(
           $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,
           $8::integer,true,'eligible',null,'pending'
         )`,
        [
          resultId,
          runId,
          roleId,
          runRow.strategyVersionId,
          personId,
          candidacyId,
          profileId,
          index + 1,
        ],
      );
      await owner.query(
        `insert into app.candidate_evaluations(
           id,sourcing_run_result_id,role_id,person_id,candidacy_id,
           strategy_version_id,profile_snapshot_id,ai_run_id,score,tier,
           ranking_reason,thresholds_version,scoring_policy_version,
           evaluation_schema_version,evidence_coverage,has_limited_evidence,
           all_positive_evidence_unknown,manual_review_required,
           ranking_reason_criterion_ids,ranking_reason_evidence_json,
           needs_enriched_evidence
         ) values(
           $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,
           $8::uuid,$9::numeric,$10::smallint,$11::text,1,1,1,$12::numeric,
           $13::boolean,$14::boolean,$14::boolean,array[$15::text],
           $16::jsonb,$17::boolean
         )`,
        [
          evaluationId,
          resultId,
          roleId,
          personId,
          candidacyId,
          runRow.strategyVersionId,
          profileId,
          randomUUID(),
          spec.score,
          spec.tier,
          spec.reason,
          spec.limited ? "0" : "1",
          spec.limited,
          spec.manual,
          criterionRow.key,
          JSON.stringify([
            {
              fieldId: "employment.current.0.title",
              value: spec.limited ? null : "Senior SDR",
            },
          ]),
          spec.limited,
        ],
      );
      // Counts and the results page read the accepted evaluation, which the
      // scoring settlement sets; the fixture writes the evaluation directly.
      await owner.query(
        `update app.sourcing_run_results set accepted_evaluation_id=$1::uuid
         where id=$2::uuid`,
        [evaluationId, resultId],
      );
      // Reconciliation counts succeeded scoring from work items and tiers from
      // evaluations, so each seeded evaluation has its succeeded scoring work.
      await owner.query(
        `insert into app.sourcing_evaluation_work_items(
           id,sourcing_run_result_id,sourcing_run_id,role_id,company_id,
           person_id,candidacy_id,profile_snapshot_id,strategy_version_id,
           contact_safety_check_id,work_generation,status,
           scoring_policy_version,thresholds_version,scoring_cost_policy_id,
           reserved_scoring_milli_credits,correlation_id,
           accepted_evaluation_id,completed_at,registered_completion_revision,
           evidence_stage
         ) values(
           $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,
           $8::uuid,$9::uuid,$10::uuid,1,'succeeded',1,1,
           'openai-gpt-5.6-terra-2026-09-09-v1',176,$11::uuid,$12::uuid,now(),
           (select completion_revision from app.sourcing_runs where id=$3::uuid),1
         )`,
        [
          randomUUID(),
          resultId,
          runId,
          roleId,
          runRow.companyId,
          personId,
          candidacyId,
          profileId,
          runRow.strategyVersionId,
          randomUUID(),
          randomUUID(),
          evaluationId,
        ],
      );
      await owner.query(
        `insert into app.candidate_signal_evaluations(
           id,sourcing_run_result_id,sourcing_run_id,person_id,
           profile_snapshot_id,signal_policy_id,policy_checksum,
           signals_schema_version,as_of_date_utc,signals_json,
           receptivity_score,signal_coverage_bp,inputs_json,correlation_id
         ) values(
           $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,
           'candidate-signals-2026-09-11-v1',
           '1d4ead807284324b2383855d8f97b0934cdfd0535e9c69c9dd5f0461d2b4025b',
           1,current_date,$6::jsonb,$7::smallint,$8::integer,$9::jsonb,
           $10::uuid
         )`,
        [
          randomUUID(),
          resultId,
          runId,
          personId,
          profileId,
          JSON.stringify({
            flags: { ...unknownSignalFlags, ...spec.signals.flags },
            measures: {
              company_tenure_months: null,
              current_role_tenure_months: null,
            },
            schemaVersion: 1,
          }),
          spec.signals.score,
          spec.signals.coverageBp,
          JSON.stringify({
            companyEvents: "unavailable",
            employerFacts: "not_requested",
            retrievalFlags: "not_requested",
            schemaVersion: 1,
          }),
          randomUUID(),
        ],
      );
      await owner.query(
        `insert into app.criterion_evaluations(
           candidate_evaluation_id,strategy_criterion_id,strategy_version_id,
           outcome,score_contribution,explanation,evidence_json,effect,
           magnitude,fulfillment,severity,evidence_field_ids
         ) values(
           $1::uuid,$2::uuid,$3::uuid,$4::text,$5::numeric,$6::text,$7::jsonb,
           'positive',3,$8::numeric,0,array['employment.current.0.title']::text[]
         )`,
        [
          evaluationId,
          criterionRow.id,
          runRow.strategyVersionId,
          spec.limited ? "unknown" : "matched",
          spec.limited ? "0" : "30",
          spec.limited
            ? "The provider did not return enough evidence."
            : "The persisted current title supports the criterion.",
          JSON.stringify([
            {
              fieldId: "employment.current.0.title",
              value: spec.limited ? null : "Senior SDR",
            },
          ]),
          spec.limited ? "0" : "1",
        ],
      );
    }
    await owner.query(
      `update app.sourcing_runs set status='evaluating',started_at=coalesce(started_at,now()),
         returned_count=3,net_new_count=3,qualified_count=1
       where id=$1::uuid and role_id=$2::uuid`,
      [runId, roleId],
    );
    await owner.query("reset role");
    await owner.query("set local session_replication_role=origin");
    await owner.query("commit");
    return Object.freeze({
      limitedName,
      ordinaryTierThreeName,
      runId,
      tierOneName,
    });
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new Error(fixtureFailureMessage, { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }
}

export type SourcingEnrichmentEvidenceFixture = Readonly<{
  enrichableName: string;
  enrichedName: string;
  enrichedSummary: string;
}>;

export type SourcingEnrichmentFixtureEvidence = Readonly<{
  enrichOutboxCount: number;
  manualItemCount: number;
}>;

function evidence(sourceFieldId: string, value: unknown = null) {
  return {
    availability: value === null ? "absent" : "present",
    sourceFieldId,
    truncation: null,
    value,
  };
}

/** A strict professional snapshot schema 2 built from explicit synthetic values. */
function syntheticEnrichedSnapshot(name: string, summary: string) {
  return {
    apiVersion: "2025-11-01",
    certifications: evidence("basic_profile.certifications"),
    collectionEvidence: {
      currentEmployment: {
        originalCount: 0,
        retainedCount: 0,
        truncated: false,
      },
      education: { originalCount: 0, retainedCount: 0, truncated: false },
      pastEmployment: { originalCount: 0, retainedCount: 0, truncated: false },
    },
    currentEmployment: [],
    devPlatform: evidence("basic_profile.dev_platform", {
      lastPushedOn: "2026-08-30",
      maximumRepositoryStars: 40,
      platform: "github",
      primaryLanguages: ["TypeScript", "Go"],
      repositoryCount: 12,
      topRepositories: [
        {
          description: "Synthetic queue library",
          language: "Go",
          stars: 40,
          topics: ["queues"],
        },
      ],
      totalStars: 55,
    }),
    education: [],
    evidenceScope: "profile_enrich",
    firstName: evidence("basic_profile.first_name"),
    fullName: evidence("basic_profile.name", name),
    headline: evidence("basic_profile.headline", "Synthetic platform engineer"),
    honors: evidence("basic_profile.honors"),
    lastName: evidence("basic_profile.last_name"),
    location: {
      city: evidence("basic_profile.location_city"),
      country: evidence("basic_profile.location_country"),
      raw: evidence("basic_profile.location_raw", "Toronto, Ontario, Canada"),
      region: evidence("basic_profile.location_region"),
    },
    normalizedTitle: evidence("basic_profile.normalized_title"),
    pastEmployment: [],
    photoUrl: evidence("professional_network.profile_picture_permalink"),
    professionalNetworkProfileUrl: evidence("social_handles.profile_url"),
    profileRanking: evidence("basic_profile.profile_ranking"),
    profileSummary: evidence("basic_profile.summary", summary),
    profileUpdatedAt: evidence("basic_profile.profile_updated_at"),
    providerPersonId: evidence("basic_profile.crustdata_person_id", 9_100_001),
    schemaVersion: 2,
    skills: evidence("basic_profile.skills", ["TypeScript", "Kubernetes"]),
  };
}

/**
 * Seed one Stage-1-scored result that may request enrichment and one result
 * whose accepted evaluation is Stage 2, then reconcile the Run through the
 * production command so it completes.
 */
export async function seedSourcingEnrichmentEvidence(
  roleId: string,
  runId: string,
): Promise<SourcingEnrichmentEvidenceFixture> {
  const owner = new Client({
    application_name: "provena_e2e_sourcing_enrichment_evidence",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  const enrichableName = "Synthetic Enrichment Candidate";
  const enrichedName = "Synthetic Enriched Candidate";
  const enrichedSummary = "Builds reliable synthetic developer platforms.";
  try {
    await owner.connect();
    await owner.query("begin");
    const run = await owner.query<{
      companyId: string;
      completionRevision: string;
      strategyVersionId: string;
    }>(
      `select role_row.company_id as "companyId",
         run_row.completion_revision::text as "completionRevision",
         run_row.strategy_version_id as "strategyVersionId"
       from app.sourcing_runs run_row
       join app.roles role_row on role_row.id=run_row.role_id
       where run_row.id=$1::uuid and run_row.role_id=$2::uuid`,
      [runId, roleId],
    );
    const runRow = run.rows[0];
    if (runRow === undefined) failFixture();
    const criterion = await owner.query<{ id: string; key: string }>(
      `select id,criterion_key as key from app.strategy_criteria
       where strategy_version_id=$1::uuid and effect='positive'
       order by ordinal limit 1`,
      [runRow.strategyVersionId],
    );
    const criterionRow = criterion.rows[0];
    if (criterionRow === undefined) failFixture();

    await owner.query("set local session_replication_role=replica");
    await owner.query("set local role provena_migrator");
    for (const [index, spec] of [
      { enriched: false, name: enrichableName },
      { enriched: true, name: enrichedName },
    ].entries()) {
      const personId = randomUUID();
      const searchSnapshotId = randomUUID();
      const resultId = randomUUID();
      const candidacyId = randomUUID();
      const profileUrl = `https://www.linkedin.com/in/synthetic-enrichment-${index + 1}`;
      await owner.query(
        `insert into app.people(id,full_name,current_headline,current_company_name,current_title)
         values($1::uuid,$2::text,'Synthetic platform engineer',
           'Synthetic Platform Systems','Staff Engineer')`,
        [personId, spec.name],
      );
      await owner.query(
        `insert into app.person_profile_snapshots(
           id,person_id,profile_schema_version,full_name,current_headline,
           current_company_name,current_title,country_code,profile_json,
           content_checksum,observed_at,evidence_scope
         ) values(
           $1::uuid,$2::uuid,1,$3::text,'Synthetic platform engineer',
           'Synthetic Platform Systems','Staff Engineer','CA',$4::jsonb,
           $5::text,now(),'search'
         )`,
        [
          searchSnapshotId,
          personId,
          spec.name,
          JSON.stringify({
            ...sourcingProfessionalProfileFixtures.strong,
            professionalNetworkProfileUrl: evidence(
              "social_handles.profile_url",
              profileUrl,
            ),
          }),
          String(index + 7).repeat(64),
        ],
      );
      await owner.query(
        `insert into app.sourcing_run_results(
           id,sourcing_run_id,role_id,strategy_version_id,person_id,
           candidacy_id,profile_snapshot_id,provider_rank,is_net_new,
           eligibility,exclusion_reason,review_disposition
         ) values(
           $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,
           $8::integer,true,'eligible',null,'pending'
         )`,
        [
          resultId,
          runId,
          roleId,
          runRow.strategyVersionId,
          personId,
          candidacyId,
          searchSnapshotId,
          index + 10,
        ],
      );
      const stages: Array<{
        evaluationId: string;
        snapshotId: string;
        stage: 1 | 2;
        workItemId: string;
      }> = [
        {
          evaluationId: randomUUID(),
          snapshotId: searchSnapshotId,
          stage: 1,
          workItemId: randomUUID(),
        },
      ];
      if (spec.enriched) {
        const enrichedSnapshotId = randomUUID();
        await owner.query(
          `insert into app.person_profile_snapshots(
             id,person_id,profile_schema_version,full_name,current_headline,
             current_company_name,current_title,country_code,profile_json,
             content_checksum,observed_at,evidence_scope
           ) values(
             $1::uuid,$2::uuid,2,$3::text,'Synthetic platform engineer',
             'Synthetic Platform Systems','Staff Engineer','CA',$4::jsonb,
             $5::text,now(),'profile_enrich'
           )`,
          [
            enrichedSnapshotId,
            personId,
            spec.name,
            JSON.stringify(
              syntheticEnrichedSnapshot(spec.name, enrichedSummary),
            ),
            "e".repeat(64),
          ],
        );
        const stage2WorkItemId = randomUUID();
        stages.push({
          evaluationId: randomUUID(),
          snapshotId: enrichedSnapshotId,
          stage: 2,
          workItemId: stage2WorkItemId,
        });
        // Replica mode skips the attempt foreign key, so the loaded state's
        // required attempt reference is a synthetic identifier.
        await owner.query(
          `insert into app.sourcing_enrichment_work_items(
             id,sourcing_run_id,sourcing_run_result_id,role_id,company_id,
             person_id,candidacy_id,phase,source,selection_rank,
             enrichment_policy_id,generation,state,attempt_id,
             base_profile_snapshot_id,enriched_profile_snapshot_id,
             stage_2_state,stage_2_work_item_id,correlation_id,completed_at
           ) values(
             $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,
             'profile','automatic',1,'sourcing-enrichment-2026-09-12-v1',1,
             'loaded',$8::uuid,$9::uuid,$10::uuid,'registered',$11::uuid,
             $12::uuid,now()
           )`,
          [
            randomUUID(),
            runId,
            resultId,
            roleId,
            runRow.companyId,
            personId,
            candidacyId,
            randomUUID(),
            searchSnapshotId,
            enrichedSnapshotId,
            stage2WorkItemId,
            randomUUID(),
          ],
        );
      }
      for (const stage of stages) {
        await owner.query(
          `insert into app.candidate_evaluations(
             id,sourcing_run_result_id,role_id,person_id,candidacy_id,
             strategy_version_id,profile_snapshot_id,ai_run_id,score,tier,
             ranking_reason,thresholds_version,scoring_policy_version,
             evaluation_schema_version,evidence_coverage,has_limited_evidence,
             all_positive_evidence_unknown,manual_review_required,
             ranking_reason_criterion_ids,ranking_reason_evidence_json,
             needs_enriched_evidence,unresolvable_weight,evidence_stage
           ) values(
             $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,
             $8::uuid,$9::numeric,2,$10::text,1,2,2,$11::numeric,false,false,
             false,array[$12::text],'[]'::jsonb,false,0,$13::smallint
           )`,
          [
            stage.evaluationId,
            resultId,
            roleId,
            personId,
            candidacyId,
            runRow.strategyVersionId,
            stage.snapshotId,
            randomUUID(),
            stage.stage === 2 ? "72" : "60",
            stage.stage === 2
              ? "Enriched evidence supports the platform criterion."
              : "Search evidence supports the platform criterion.",
            stage.stage === 2 ? "0.8000" : "0.5000",
            criterionRow.key,
            stage.stage,
          ],
        );
        await owner.query(
          `insert into app.criterion_evaluations(
             candidate_evaluation_id,strategy_criterion_id,strategy_version_id,
             outcome,score_contribution,explanation,evidence_json,effect,
             magnitude,fulfillment,severity,evidence_field_ids,
             resolvable_on_scope
           ) values(
             $1::uuid,$2::uuid,$3::uuid,'matched','30',
             'The persisted profile supports the criterion.',$4::jsonb,
             'positive',3,'1',0,array['basic_profile.headline']::text[],true
           )`,
          [
            stage.evaluationId,
            criterionRow.id,
            runRow.strategyVersionId,
            JSON.stringify([
              {
                fieldId: "basic_profile.headline",
                value: "Synthetic platform engineer",
              },
            ]),
          ],
        );
        await owner.query(
          `insert into app.sourcing_evaluation_work_items(
             id,sourcing_run_result_id,sourcing_run_id,role_id,company_id,
             person_id,candidacy_id,profile_snapshot_id,strategy_version_id,
             contact_safety_check_id,work_generation,status,
             scoring_policy_version,thresholds_version,scoring_cost_policy_id,
             reserved_scoring_milli_credits,correlation_id,
             accepted_evaluation_id,completed_at,registered_completion_revision,
             evidence_stage
           ) values(
             $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,
             $8::uuid,$9::uuid,$10::uuid,1,'succeeded',2,1,
             'openai-gpt-5.6-terra-2026-09-11-v4',176,$11::uuid,$12::uuid,
             now(),$13::bigint,$14::smallint
           )`,
          [
            stage.workItemId,
            resultId,
            runId,
            roleId,
            runRow.companyId,
            personId,
            candidacyId,
            stage.snapshotId,
            runRow.strategyVersionId,
            randomUUID(),
            randomUUID(),
            stage.evaluationId,
            runRow.completionRevision,
            stage.stage,
          ],
        );
      }
      await owner.query(
        `update app.sourcing_run_results set accepted_evaluation_id=$1::uuid
         where id=$2::uuid`,
        [stages.at(-1)!.evaluationId, resultId],
      );
    }
    // Reconciliation recounts eligible results against the Run's returned
    // count, so the two seeded results are counted as returned too.
    await owner.query(
      "update app.sourcing_runs set returned_count=returned_count+2 where id=$1::uuid",
      [runId],
    );
    // Enrichment is offered only for Runs pinned to a scoring policy that reads
    // enriched evidence; the capability fixture requests the Run under v1.
    await owner.query(
      `update app.sourcing_run_jobs
       set scoring_cost_policy_id='openai-gpt-5.6-terra-2026-09-11-v4',
         scoring_policy_version=2
       where sourcing_run_id=$1::uuid`,
      [runId],
    );
    await owner.query("reset role");
    await owner.query("set local session_replication_role=origin");
    await owner.query("commit");

    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      "select private.reconcile_sourcing_run($1::uuid,$2::uuid)",
      [runId, randomUUID()],
    );
    await owner.query("commit");
    return Object.freeze({ enrichableName, enrichedName, enrichedSummary });
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new Error(fixtureFailureMessage, { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }
}

export async function readSourcingEnrichmentFixtureEvidence(
  runId: string,
): Promise<SourcingEnrichmentFixtureEvidence> {
  const owner = new Client({
    application_name: "provena_e2e_sourcing_enrichment_read",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await owner.connect();
    await owner.query("begin transaction read only");
    await owner.query("set local role provena_migrator");
    const result = await owner.query<SourcingEnrichmentFixtureEvidence>(
      `select
         (select pg_catalog.count(*)::integer
          from app.sourcing_enrichment_work_items item_row
          where item_row.sourcing_run_id=$1::uuid
            and item_row.source='manual') as "manualItemCount",
         (select pg_catalog.count(*)::integer from app.outbox_events event_row
          where event_row.event_type='provena/sourcing-run.enrich.requested.v1'
            and event_row.payload_json->>'recordId'=$1::text) as "enrichOutboxCount"`,
      [runId],
    );
    await owner.query("commit");
    const row = result.rows[0];
    if (row === undefined) failFixture();
    return Object.freeze(row);
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new Error(fixtureFailureMessage, { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }
}

export async function readLatestSourcingRunId(
  roleId: string,
): Promise<string | null> {
  const owner = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
  });
  try {
    await owner.connect();
    await owner.query("set role provena_migrator");
    const result = await owner.query<{ id: string }>(
      "select id::text from app.sourcing_runs where role_id=$1::uuid and source='crust_search' order by run_number desc limit 1",
      [roleId],
    );
    return result.rows[0]?.id ?? null;
  } finally {
    await owner.end();
  }
}
