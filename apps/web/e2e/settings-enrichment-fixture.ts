import { randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import {
  createMembersFixture,
  restoreSyntheticEnrichmentGlobals,
  snapshotSyntheticEnrichmentGlobals,
} from "./outreach-members-fixture";

const fixtureFailure = "Synthetic Settings enrichment ledger fixture failed.";
const maximumSafeInteger = 9_007_199_254_740_991;

type LedgerFixture = Readonly<{
  addNonQualifyingAttempts(): Promise<void>;
  addQualifyingAttempts(count: number): Promise<void>;
  bounceVerifiedContact(): Promise<void>;
  makeFiguresUnsafe(): Promise<void>;
}>;

type LedgerScope = Readonly<{
  candidacyId: string;
  contactMethodId: string;
  membershipId: string;
  personId: string;
  workItemId: string;
}>;

async function withOwner<T>(operation: (owner: Client) => Promise<T>) {
  const owner = new Client({
    application_name: "provena_e2e_settings_enrichment_ledger",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await owner.connect();
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query("set constraints all deferred");
    const result = await operation(owner);
    await owner.query("commit");
    return result;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new Error(fixtureFailure, { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }
}

async function createLedgerScope(roleId: string): Promise<LedgerScope> {
  return withOwner(async (owner) => {
    const selected = await owner.query<{
      campaign_id: string;
      candidacy_id: string;
      company_id: string;
      membership_id: string;
      person_id: string;
      publication_batch_id: string;
      role_id: string;
    }>(
      `select membership.campaign_id, membership.candidacy_id,
         role.company_id, membership.id as membership_id, membership.person_id,
         membership.publication_batch_id, membership.role_id
       from app.campaign_memberships as membership
       join app.roles as role on role.id = membership.role_id
       where membership.role_id = $1::uuid
       order by membership.id limit 1`,
      [roleId],
    );
    const row = selected.rows[0];
    if (row === undefined) throw new Error(fixtureFailure);

    const contactMethodId = randomUUID();
    const workItemId = randomUUID();
    const requestOutboxId = randomUUID();
    const correlationId = randomUUID();
    await owner.query(
      `insert into app.outbox_events (
         id, aggregate_type, aggregate_id, event_type, payload_json,
         payload_schema_version, idempotency_key, correlation_id
       ) values (
         $1::uuid, 'campaign_publication_batch', $2::uuid,
         'provena/publication.enrich.requested.v1',
         pg_catalog.jsonb_build_object(
           'schemaVersion', 1, 'outboxEventId', $1::uuid,
           'recordId', $2::uuid, 'companyId', $3::uuid, 'roleId', $4::uuid,
           'candidacyId', null, 'causationId', null,
           'correlationId', $5::uuid
         ), 1, $6::text, $5::uuid
       )`,
      [
        requestOutboxId,
        row.publication_batch_id,
        row.company_id,
        row.role_id,
        correlationId,
        `settings-acceptance:${row.campaign_id}:${requestOutboxId}`,
      ],
    );
    await owner.query(
      `insert into app.contact_methods (
         id, person_id, kind, classification, value, normalized_value,
         verification_status, verified_at, first_seen_at, last_seen_at
       ) values (
         $1::uuid, $2::uuid, 'email', 'personal',
         'settings-acceptance@example.test', 'settings-acceptance@example.test',
         'verified', now(), now(), now()
       )`,
      [contactMethodId, row.person_id],
    );
    await owner.query(
      `insert into app.enrichment_work_items (
         id, campaign_membership_id, publication_batch_id, person_id,
         generation, request_outbox_id, state, resolved_contact_method_id
       ) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 0,
         $5::uuid, 'completed', $6::uuid)`,
      [
        workItemId,
        row.membership_id,
        row.publication_batch_id,
        row.person_id,
        requestOutboxId,
        contactMethodId,
      ],
    );
    return {
      candidacyId: row.candidacy_id,
      contactMethodId,
      membershipId: row.membership_id,
      personId: row.person_id,
      workItemId,
    };
  });
}

async function insertAttemptWithOwner(
  owner: Client,
  connectionId: string,
  scope: LedgerScope,
  input: Readonly<{
    attemptNumber: number;
    completedOffsetSeconds: number;
    contactMethodId?: string;
    credits: number | null;
    errorCode?: "ambiguous" | "provider_timeout";
    identityMatch?: "matched" | "none" | "uncertain";
    outcome?: "error" | "not_found" | "verified_personal";
    status: "failed" | "succeeded";
  }>,
): Promise<void> {
  await owner.query(
    `insert into app.enrichment_attempts (
         id, campaign_membership_id, candidacy_id, person_id,
         provider_connection_id, provider, attempt_number, status, outcome,
         contact_method_id, identity_match, requested_at, completed_at,
         error_code, idempotency_key, provider_credits_used, work_item_id,
         work_generation, claim_token, call_admitted_at, call_permit_id,
         provider_dispatched
       ) values (
         $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 'crust',
         $6::integer, $7::app.work_status, $8::text, $9::uuid, $10::text,
         timestamptz '2026-01-01 00:00:00+00' + $11::integer * interval '1 second',
         timestamptz '2026-01-01 00:00:01+00' + $11::integer * interval '1 second',
         $12::text, $13::text, $14::numeric, $15::uuid, 0, $16::uuid,
         timestamptz '2026-01-01 00:00:00+00' + $11::integer * interval '1 second',
         $17::uuid, true
       )`,
    [
      randomUUID(),
      scope.membershipId,
      scope.candidacyId,
      scope.personId,
      connectionId,
      input.attemptNumber,
      input.status,
      input.outcome ?? null,
      input.contactMethodId ?? null,
      input.identityMatch ?? null,
      input.completedOffsetSeconds,
      input.errorCode ?? null,
      `settings-acceptance-${scope.workItemId}-${input.attemptNumber}`,
      input.credits,
      scope.workItemId,
      randomUUID(),
      randomUUID(),
    ],
  );
}

async function insertAttempt(
  connectionId: string,
  scope: LedgerScope,
  input: Parameters<typeof insertAttemptWithOwner>[3],
): Promise<void> {
  await withOwner((owner) =>
    insertAttemptWithOwner(owner, connectionId, scope, input),
  );
}

/** Builds complete local ledger operands while every mounted read stays production-shaped. */
export async function withSettingsEnrichmentLedger(
  memberId: string,
  connectionId: string,
  operation: (fixture: LedgerFixture) => Promise<void>,
): Promise<void> {
  const snapshot = await snapshotSyntheticEnrichmentGlobals();
  let roleId: string | null = null;
  try {
    const members = await createMembersFixture(
      memberId,
      [{ name: "Settings ledger person", status: "pending_enrichment" }],
      { sequence: false, sending: "warming" },
    );
    roleId = members.roleId;
    const scope = await createLedgerScope(roleId);
    let qualifying = 0;
    await operation({
      async addNonQualifyingAttempts() {
        await insertAttempt(connectionId, scope, {
          attemptNumber: 1,
          completedOffsetSeconds: 10_000,
          credits: 2,
          errorCode: "provider_timeout",
          outcome: "error",
          status: "failed",
        });
        await insertAttempt(connectionId, scope, {
          attemptNumber: 2,
          completedOffsetSeconds: 10_001,
          credits: null,
          errorCode: "ambiguous",
          outcome: "error",
          status: "failed",
        });
        await insertAttempt(connectionId, scope, {
          attemptNumber: 3,
          completedOffsetSeconds: 10_002,
          credits: null,
          identityMatch: "uncertain",
          outcome: "not_found",
          status: "succeeded",
        });
      },
      async addQualifyingAttempts(count) {
        await withOwner(async (owner) => {
          for (let index = 0; index < count; index += 1) {
            const sequence = qualifying + index;
            await insertAttemptWithOwner(owner, connectionId, scope, {
              attemptNumber: 100 + sequence,
              completedOffsetSeconds: sequence,
              ...(sequence === 0
                ? { contactMethodId: scope.contactMethodId }
                : {}),
              credits: sequence === 1 ? null : 1,
              identityMatch: sequence === 0 ? "matched" : "none",
              outcome: sequence === 0 ? "verified_personal" : "not_found",
              status: "succeeded",
            });
          }
        });
        qualifying += count;
      },
      async bounceVerifiedContact() {
        await withOwner((owner) =>
          owner.query(
            `update app.contact_methods set verification_status = 'invalid',
               invalidated_at = now(), invalid_reason = 'hard_bounce'
             where id = $1::uuid`,
            [scope.contactMethodId],
          ),
        );
      },
      async makeFiguresUnsafe() {
        for (let index = 0; index < 2; index += 1)
          await insertAttempt(connectionId, scope, {
            attemptNumber: 10_000 + index,
            completedOffsetSeconds: 20_000 + index,
            credits: maximumSafeInteger,
            identityMatch: "none",
            outcome: "not_found",
            status: "succeeded",
          });
      },
    });
  } finally {
    await restoreSyntheticEnrichmentGlobals(snapshot, roleId);
  }
}
