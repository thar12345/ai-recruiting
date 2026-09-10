import { randomUUID } from "node:crypto";

import type { Client } from "pg";

/** Synthetic expectations for the existing local backup smoke runner only. */
export interface SourcingSearchRecoveryFixture {
  readonly authorizationId: string;
  readonly claimToken: string;
  readonly jobRunId: string;
  readonly memberId: string;
  readonly personId: string;
  readonly profileReferenceId: string;
  readonly profileSnapshotId: string;
  readonly providerAttemptId: string;
  readonly providerConnectionId: string;
  readonly quarantineId: string;
  readonly receiptId: string;
  readonly receiptRowId: string;
  readonly permitId: string;
  readonly settlementId: string;
  readonly sourcingRunId: string;
}

export interface SourcingSearchRecoveryExpectation {
  readonly fixture: SourcingSearchRecoveryFixture;
  readonly fingerprint: string;
}

export function sourcingSearchRecoveryFixture(input: {
  readonly claimToken: string;
  readonly jobRunId: string;
  readonly memberId: string;
  readonly personId: string;
  readonly permitId: string;
  readonly providerAttemptId: string;
  readonly providerConnectionId: string;
  readonly sourcingRunId: string;
}): SourcingSearchRecoveryFixture {
  return Object.freeze({
    ...input,
    authorizationId: randomUUID(),
    profileReferenceId: randomUUID(),
    profileSnapshotId: randomUUID(),
    quarantineId: randomUUID(),
    receiptId: randomUUID(),
    receiptRowId: randomUUID(),
    settlementId: randomUUID(),
  });
}

function requireProof(proven: boolean): void {
  if (!proven)
    throw new Error("Synthetic sourcing Search recovery proof failed.");
}

async function fingerprint(
  client: Client,
  fixture: SourcingSearchRecoveryFixture,
): Promise<string> {
  const result = await client.query<{
    readonly coherent: boolean;
    readonly fingerprint: string;
  }>(
    `select
       pg_catalog.encode(extensions.digest(pg_catalog.jsonb_build_object(
         'receipt',pg_catalog.to_jsonb(receipt_row),
         'row',pg_catalog.to_jsonb(profile_row),
         'quarantine',pg_catalog.to_jsonb(quarantine_row),
         'reference',pg_catalog.to_jsonb(reference_row),
         'authorization',pg_catalog.to_jsonb(authorization_row),
         'settlement',pg_catalog.to_jsonb(settlement_row),
         'snapshot',pg_catalog.to_jsonb(snapshot_row)
       )::text,'sha256'),'hex') as fingerprint,
       receipt_row.selected_for_ingestion
         and receipt_row.ingestion_state='completed'
         and receipt_row.returned_count=2
         and receipt_row.next_ordinal=2
         and receipt_row.ingested_count=1
         and receipt_row.quarantined_count=1
         and profile_row.state='ingested'
         and profile_row.person_id=$2::uuid
         and profile_row.profile_snapshot_id=$3::uuid
         and quarantine_row.reason='invalid_row_shape'
         and reference_row.provider_rank=1
         and reference_row.person_id=$2::uuid
         and authorization_row.predecessor_attempt_id=$4::uuid
         and authorization_row.member_id=$5::uuid
         and authorization_row.maximum_credits_milli=100000
         and settlement_row.outcome='unknown'
         and settlement_row.dispatched
         and settlement_row.usage_outcome='unknown'
         and settlement_row.error_code='provider_unavailable'
         and snapshot_row.evidence_scope='search'
         and snapshot_row.person_id=$2::uuid as coherent
     from app.sourcing_search_receipts receipt_row
     join app.sourcing_search_receipt_rows profile_row
       on profile_row.receipt_id=receipt_row.id
     join app.sourcing_search_quarantines quarantine_row
       on quarantine_row.receipt_id=receipt_row.id
     join app.sourcing_search_profile_references reference_row
       on reference_row.receipt_row_id=profile_row.id
     join app.sourcing_search_replacement_authorizations authorization_row
       on authorization_row.sourcing_run_id=receipt_row.sourcing_run_id
     join app.sourcing_search_settlements settlement_row
       on settlement_row.provider_attempt_id=receipt_row.provider_attempt_id
     join app.person_profile_snapshots snapshot_row
       on snapshot_row.id=profile_row.profile_snapshot_id
     where receipt_row.id=$1::uuid`,
    [
      fixture.receiptId,
      fixture.personId,
      fixture.profileSnapshotId,
      fixture.providerAttemptId,
      fixture.memberId,
    ],
  );
  const row = result.rows[0];
  requireProof(
    result.rows.length === 1 &&
      row?.coherent === true &&
      /^[0-9a-f]{64}$/u.test(row.fingerprint),
  );
  if (row === undefined)
    throw new Error("Synthetic sourcing Search recovery row missing.");
  return row.fingerprint;
}

/** Caller owns the existing synthetic Run graph and local fixture transaction. */
export async function seedSourcingSearchRecoveryFixture(
  client: Client,
  fixture: SourcingSearchRecoveryFixture,
): Promise<SourcingSearchRecoveryExpectation> {
  await client.query(
    `update app.sourcing_run_jobs
     set authorized_search_credit_ceiling_milli=
       initial_search_credit_ceiling_milli*2
     where sourcing_run_id=$1::uuid`,
    [fixture.sourcingRunId],
  );
  await client.query(
    `insert into app.person_profile_snapshots(
       id,person_id,provider_connection_id,external_profile_id,
       profile_schema_version,full_name,current_headline,current_company_name,
       current_title,evidence_scope,profile_json,content_checksum,observed_at
     ) values(
       $1::uuid,$2::uuid,$3::uuid,$4::text,1,'Synthetic Search Person',
       'Synthetic headline','Synthetic Company','Synthetic title','search',
       jsonb_build_object(
         'schemaVersion',1,'apiVersion','2025-11-01',
         'evidenceScope','search','fixtureKind','backup_recovery'
       ),repeat('a',64),clock_timestamp()
     )`,
    [
      fixture.profileSnapshotId,
      fixture.personId,
      fixture.providerConnectionId,
      `search-recovery:${fixture.personId}`,
    ],
  );
  await client.query(
    `insert into app.sourcing_search_receipts(
       id,sourcing_run_id,job_run_id,provider_attempt_id,
       provider_connection_id,generation,schema_version,api_version,
       request_hash,response_checksum,response_bytes,returned_count,
       provider_total_count,normalized_response_json,ingestion_state,
       next_ordinal,ingested_count,quarantined_count,observed_at,completed_at
     ) values(
       $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,1,1,'2025-11-01',
       repeat('d',64),repeat('e',64),256,2,2,
       jsonb_build_object(
         'schemaVersion',1,'apiVersion','2025-11-01',
         'profiles',jsonb_build_array(),'quarantines',jsonb_build_array()
       ),'completed',2,1,1,clock_timestamp(),clock_timestamp()
     )`,
    [
      fixture.receiptId,
      fixture.sourcingRunId,
      fixture.jobRunId,
      fixture.providerAttemptId,
      fixture.providerConnectionId,
    ],
  );
  await client.query(
    `insert into app.sourcing_search_receipt_rows(
       id,receipt_id,sourcing_run_id,job_run_id,generation,ordinal,
       provider_ordinal,profile_json,profile_checksum,state,
       provider_person_id,professional_network_url,person_id,
       profile_snapshot_id,processed_at
     ) values(
       $1::uuid,$2::uuid,$3::uuid,$4::uuid,1,0,0,
       jsonb_build_object(
         'schemaVersion',1,'apiVersion','2025-11-01',
         'evidenceScope','search','fixtureKind','backup_recovery'
       ),repeat('a',64),'ingested',$5::text,$6::text,$7::uuid,$8::uuid,
       clock_timestamp()
     )`,
    [
      fixture.receiptRowId,
      fixture.receiptId,
      fixture.sourcingRunId,
      fixture.jobRunId,
      `recovery-${fixture.personId}`,
      `https://www.linkedin.com/in/${fixture.personId}`,
      fixture.personId,
      fixture.profileSnapshotId,
    ],
  );
  await client.query(
    `insert into app.sourcing_search_quarantines(
       id,receipt_id,sourcing_run_id,generation,provider_ordinal,reason,
       shape_evidence_json
     ) values(
       $1::uuid,$2::uuid,$3::uuid,1,1,'invalid_row_shape',
       jsonb_build_object(
         'valueKind','object','topLevelKeyCount',1,
         'topLevelArrayLength',null,'nodeCountCapped',2,
         'maximumDepthCapped',1
       )
     )`,
    [fixture.quarantineId, fixture.receiptId, fixture.sourcingRunId],
  );
  await client.query(
    `insert into app.sourcing_search_profile_references(
       id,sourcing_run_id,receipt_id,receipt_row_id,provider_rank,person_id,
       profile_snapshot_id
     ) values($1::uuid,$2::uuid,$3::uuid,$4::uuid,1,$5::uuid,$6::uuid)`,
    [
      fixture.profileReferenceId,
      fixture.sourcingRunId,
      fixture.receiptId,
      fixture.receiptRowId,
      fixture.personId,
      fixture.profileSnapshotId,
    ],
  );
  await client.query(
    `insert into app.sourcing_search_replacement_authorizations(
       id,sourcing_run_id,generation,predecessor_attempt_id,member_id,
       normalized_reason,maximum_credits_milli,idempotency_key,correlation_id
     ) values(
       $1::uuid,$2::uuid,1,$3::uuid,$4::uuid,
       'Synthetic recovery authorization.',100000,$5::text,$6::uuid
     )`,
    [
      fixture.authorizationId,
      fixture.sourcingRunId,
      fixture.providerAttemptId,
      fixture.memberId,
      `recovery-search:${fixture.authorizationId}`,
      randomUUID(),
    ],
  );
  await client.query(
    `insert into app.sourcing_search_settlements(
       id,provider_attempt_id,endpoint,sourcing_run_id,generation,claim_token,
       permit_id,outcome,dispatched,usage_outcome,error_code,correlation_id
     ) values(
       $1::uuid,$2::uuid,'search',$3::uuid,1,$4::uuid,$5::uuid,
       'unknown',true,'unknown','provider_unavailable',$6::uuid
     )`,
    [
      fixture.settlementId,
      fixture.providerAttemptId,
      fixture.sourcingRunId,
      fixture.claimToken,
      fixture.permitId,
      randomUUID(),
    ],
  );
  return Object.freeze({
    fixture,
    fingerprint: await fingerprint(client, fixture),
  });
}

export async function verifySourcingSearchRecoveryFixture(
  client: Client,
  expected: SourcingSearchRecoveryExpectation,
): Promise<void> {
  requireProof(
    (await fingerprint(client, expected.fixture)) === expected.fingerprint,
  );
}

/** Called inside the smoke runner's existing owner-only replica cleanup. */
export async function cleanSourcingSearchRecoveryFixture(
  client: Client,
  fixture: SourcingSearchRecoveryFixture,
): Promise<void> {
  await client.query(
    "delete from app.sourcing_search_profile_references where id=$1::uuid",
    [fixture.profileReferenceId],
  );
  await client.query(
    "delete from app.sourcing_search_quarantines where id=$1::uuid",
    [fixture.quarantineId],
  );
  await client.query(
    "delete from app.sourcing_search_receipt_rows where id=$1::uuid",
    [fixture.receiptRowId],
  );
  await client.query(
    "delete from app.sourcing_search_receipts where id=$1::uuid",
    [fixture.receiptId],
  );
  await client.query(
    "delete from app.sourcing_search_replacement_authorizations where id=$1::uuid",
    [fixture.authorizationId],
  );
  await client.query(
    "delete from app.sourcing_search_settlements where id=$1::uuid",
    [fixture.settlementId],
  );
  await client.query(
    "delete from app.person_profile_snapshots where id=$1::uuid",
    [fixture.profileSnapshotId],
  );
}
