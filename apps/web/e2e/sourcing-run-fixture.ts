import { randomUUID } from "node:crypto";

import {
  crustContactCapabilityFields,
  crustKnownResponseFields,
  crustSearchCapabilityFields,
  projectCrustCapabilityDiscoveryObservation,
} from "@provena/application";
import { FakeCrustCapabilityDiscovery } from "@provena/testkit/crust-capability-discovery-fake";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

const fixtureFailureMessage = "Synthetic sourcing Run fixture failed.";

export type SourcingRunFixtureEvidence = Readonly<{
  executeJobCount: number;
  executeOutboxCount: number;
  roleStatus: "active" | "archived" | "draft" | "paused";
  roleTimeZone: string;
  runCount: number;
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
): Promise<T> {
  const connectionId = randomUUID();
  const owner = new Client({
    application_name: "provena_e2e_sourcing_run_capability",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  let connected = false;
  try {
    await owner.connect();
    connected = true;
    await owner.query("set role provena_migrator");
    const existing = await owner.query(
      "select id from app.provider_connections where provider='crust' and scope_type='global' and scope_key='global'",
    );
    if (existing.rows.length !== 0) failFixture();

    const fake = new FakeCrustCapabilityDiscovery();
    fake.respondWith("permissions", {
      body: {
        api_version: "2025-11-01",
        endpoints: [
          {
            effective_rate_limit_rpm: 30,
            fields: {
              disabled: [],
              enabled: [...crustSearchCapabilityFields],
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
        await owner.query(
          "delete from app.provider_connections where id=$1::uuid",
          [connectionId],
        );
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
