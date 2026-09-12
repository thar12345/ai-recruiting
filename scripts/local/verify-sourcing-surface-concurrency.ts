import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

import {
  cleanUpWithoutOutranking,
  describeCaughtDiagnostic,
  diagnosticValue,
} from "./cleanup-diagnostics.js";

const failureMessage = "Isolated A5-07 concurrency verification failed.";
const sharedLocalDatabasePort = "54322";

/**
 * The races assert against lock-status rows, so their messages are not printed
 * by the foundation lane. A failure names only the closed stage that refused
 * and the redacted class of what it threw.
 */
export const sourcingSurfaceStages = [
  "target-preflight",
  "connect",
  "identity-race",
  "fixture",
  "suppression-guard-race",
  "contact-proof-race",
  "initial-event-atomicity",
  "override-continuation-race",
  "cleanup",
  "target-postflight",
  "target-dispose",
] as const;
export type SourcingSurfaceStage = (typeof sourcingSurfaceStages)[number];

export function formatSourcingSurfaceFailure(
  stage: SourcingSurfaceStage,
  cause: string | null,
): string {
  return cause === null
    ? `Sourcing surface concurrency failed: stage=${stage}.`
    : `Sourcing surface concurrency failed: stage=${stage} cause=${diagnosticValue(cause)}.`;
}

type ProbeName = "atomic" | "contact" | "override" | "suppression";

interface RunFixture {
  readonly approvalId: string;
  readonly correlationId: string;
  readonly jobId: string;
  readonly outboxId: string;
  readonly personId: string;
  readonly profileId: string;
  readonly receiptId: string;
  readonly receiptRowId: string;
  readonly referenceId: string;
  readonly roleId: string;
  readonly runId: string;
  readonly strategyId: string;
  readonly strategyVersionId: string;
}

interface Fixture {
  readonly authUserId: string;
  readonly companyBrainId: string;
  readonly companyBrainVersionId: string;
  readonly companyId: string;
  contactCandidacyId: string;
  readonly contactConversationId: string;
  readonly contactMessageId: string;
  readonly crustConnectionId: string;
  readonly instantlyConnectionId: string;
  readonly memberId: string;
  readonly otherRoleId: string;
  overrideCandidacyId: string;
  readonly overrideConversationId: string;
  readonly overrideMessageId: string;
  readonly roleBrainId: string;
  readonly roleBrainVersionId: string;
  readonly runs: Readonly<Record<ProbeName, RunFixture>>;
  readonly suppressionLinkedInUrl: string;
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

function runFixture(): RunFixture {
  return {
    approvalId: randomUUID(),
    correlationId: randomUUID(),
    jobId: randomUUID(),
    outboxId: randomUUID(),
    personId: randomUUID(),
    profileId: randomUUID(),
    receiptId: randomUUID(),
    receiptRowId: randomUUID(),
    referenceId: randomUUID(),
    roleId: randomUUID(),
    runId: randomUUID(),
    strategyId: randomUUID(),
    strategyVersionId: randomUUID(),
  };
}

function fixture(): Fixture {
  return {
    authUserId: randomUUID(),
    companyBrainId: randomUUID(),
    companyBrainVersionId: randomUUID(),
    companyId: randomUUID(),
    contactCandidacyId: "",
    contactConversationId: randomUUID(),
    contactMessageId: randomUUID(),
    crustConnectionId: randomUUID(),
    instantlyConnectionId: randomUUID(),
    memberId: randomUUID(),
    otherRoleId: randomUUID(),
    overrideCandidacyId: "",
    overrideConversationId: randomUUID(),
    overrideMessageId: randomUUID(),
    roleBrainId: randomUUID(),
    roleBrainVersionId: randomUUID(),
    runs: {
      atomic: runFixture(),
      contact: runFixture(),
      override: runFixture(),
      suppression: runFixture(),
    },
    suppressionLinkedInUrl: `linkedin.com/in/a507-suppression-${randomUUID()}`,
  };
}

function databaseClient(
  connectionString: string,
  applicationName: string,
): Client {
  return new Client({
    application_name: applicationName,
    connectionString,
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
  });
}

async function requireBlockedBy(
  observer: Client,
  blockedProcessId: number,
  blockingProcessId: number,
  label: string,
): Promise<void> {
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
    blocking_pids: readonly number[];
    state: string | null;
    wait_event: string | null;
    wait_event_type: string | null;
  }>(
    `select pg_catalog.pg_blocking_pids($1::integer) as blocking_pids,
       state,wait_event_type,wait_event
     from pg_catalog.pg_stat_activity where pid=$1::integer`,
    [blockedProcessId],
  );
  assert.fail(
    `${failureMessage} ${label}: ${JSON.stringify(status.rows[0] ?? null)}; expected blocker ${blockingProcessId}.`,
  );
}

async function processId(client: Client): Promise<number> {
  const result = await client.query<{ process_id: number }>(
    "select pg_catalog.pg_backend_pid() as process_id",
  );
  const value = result.rows[0]?.process_id;
  assert.notEqual(value, undefined, failureMessage);
  return value as number;
}

async function createFixture(owner: Client, ids: Fixture): Promise<void> {
  await owner.query("reset role");
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users(id) values($1::uuid)", [
      ids.authUserId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members(id,auth_user_id,email,display_name,status)
       values($1::uuid,$2::uuid,$3::extensions.citext,
         'A5-07 concurrency reviewer','active')`,
      [ids.memberId, ids.authUserId, `a507-${ids.memberId}@example.invalid`],
    );
    await owner.query(
      `insert into app.companies(
         id,name,slug,status,time_zone,created_by_member_id
       ) values(
         $1::uuid,'A5-07 concurrency company',$2::extensions.citext,
         'active','UTC',$3::uuid
       )`,
      [ids.companyId, `a507-${ids.companyId}`, ids.memberId],
    );
    const roleIds = [
      ids.runs.suppression.roleId,
      ids.runs.contact.roleId,
      ids.runs.atomic.roleId,
      ids.runs.override.roleId,
      ids.otherRoleId,
    ];
    await owner.query(
      `insert into app.roles(
         id,company_id,title,status,time_zone,created_by_member_id
       )
       select role_id,$1::uuid,'A5-07 concurrency role '||ordinality,
         'active','UTC',$2::uuid
       from pg_catalog.unnest($3::uuid[]) with ordinality roles(role_id,ordinality)`,
      [ids.companyId, ids.memberId, roleIds],
    );
    await owner.query(
      `insert into app.provider_connections(
         id,provider,scope_type,scope_key,display_name,status,connected_at,
         config_json,capabilities_json
       ) values
       ($1::uuid,'instantly','global','global',$2::text,'connected',now(),'{}','{}'),
       ($3::uuid,'crust','global','global',$4::text,'connected',now(),'{}','{}')`,
      [
        ids.instantlyConnectionId,
        `A5-07 sending ${ids.instantlyConnectionId}`,
        ids.crustConnectionId,
        `A5-07 search ${ids.crustConnectionId}`,
      ],
    );
    const people = Object.values(ids.runs).map((run) => run.personId);
    await owner.query(
      `insert into app.people(id,full_name)
       select person_id,'A5-07 concurrency person '||ordinality
       from pg_catalog.unnest($1::uuid[])
         with ordinality people(person_id,ordinality)`,
      [people],
    );

    const contactOpen = await owner.query<{
      candidacy_id: string;
      outcome: string;
    }>(
      `select candidacy_id::text,outcome from private.open_candidacy(
         $1::uuid,$2::uuid,'system',null,null,null,null,
         'a507_concurrency_fixture',null,now(),$3::uuid,null
       )`,
      [ids.otherRoleId, ids.runs.contact.personId, randomUUID()],
    );
    const overrideOpen = await owner.query<{
      candidacy_id: string;
      outcome: string;
    }>(
      `select candidacy_id::text,outcome from private.open_candidacy(
         $1::uuid,$2::uuid,'system',null,null,null,null,
         'a507_concurrency_fixture',null,now(),$3::uuid,null
       )`,
      [ids.otherRoleId, ids.runs.override.personId, randomUUID()],
    );
    assert.equal(contactOpen.rows[0]?.outcome, "opened", failureMessage);
    assert.equal(overrideOpen.rows[0]?.outcome, "opened", failureMessage);
    ids.contactCandidacyId = contactOpen.rows[0]?.candidacy_id ?? "";
    ids.overrideCandidacyId = overrideOpen.rows[0]?.candidacy_id ?? "";
    await owner.query(
      `insert into app.conversations(
         id,company_id,role_id,candidacy_id,channel,
         provider_connection_id,status
       ) values
       ($1::uuid,$2::uuid,$3::uuid,$4::uuid,'email',$5::uuid,'open'),
       ($6::uuid,$2::uuid,$3::uuid,$7::uuid,'email',$5::uuid,'open')`,
      [
        ids.contactConversationId,
        ids.companyId,
        ids.otherRoleId,
        ids.contactCandidacyId,
        ids.instantlyConnectionId,
        ids.overrideConversationId,
        ids.overrideCandidacyId,
      ],
    );
    await owner.query(
      `insert into app.messages(
         id,conversation_id,company_id,role_id,candidacy_id,person_id,
         channel,direction,sender_actor_kind,sender_provider_connection_id,
         body_text,provider_connection_id,delivery_status,sent_at,occurred_at
       ) values(
         $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,
         'email','outbound','provider',$7::uuid,'Synthetic prior contact.',
         $7::uuid,'sent',now()-interval '2 days',now()-interval '2 days'
       )`,
      [
        ids.overrideMessageId,
        ids.overrideConversationId,
        ids.companyId,
        ids.otherRoleId,
        ids.overrideCandidacyId,
        ids.runs.override.personId,
        ids.instantlyConnectionId,
      ],
    );

    // A5-05/A5-06 parents are narrow retained input fixtures. The A5-07 rows
    // asserted below are always created with production triggers enabled.
    await owner.query("reset role");
    await owner.query("set local session_replication_role=replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.person_identifiers(
         person_id,kind,provider_connection_id,raw_value,normalized_value,
         is_primary,first_seen_at,last_seen_at
       ) values($1::uuid,'linkedin_url',null,$2::text,$2::text,true,now(),now())`,
      [ids.runs.suppression.personId, ids.suppressionLinkedInUrl],
    );
    await owner.query(
      `insert into app.person_profile_snapshots(
         id,person_id,profile_schema_version,full_name,current_headline,
         current_company_name,current_title,country_code,profile_json,
         content_checksum,observed_at,evidence_scope
       )
       select profile_id,($2::uuid[])[ordinality],1,
         'A5-07 concurrency profile',
         'Synthetic headline','Synthetic company','Synthetic title','CA',
         '{"location":{"value":"Toronto, Canada"}}'::jsonb,
         pg_catalog.repeat(($3::text[])[ordinality],64),
         now()-interval '1 day','search'
       from pg_catalog.unnest($1::uuid[])
         with ordinality profiles(profile_id,ordinality)`,
      [
        Object.values(ids.runs).map((run) => run.profileId),
        people,
        ["a", "b", "c", "d"],
      ],
    );
    await owner.query(
      `insert into app.role_brain_versions(
         id,role_brain_id,version_number,source,schema_version,
         content_checksum,section_coverage_json,created_by_member_id
       ) values($1::uuid,$2::uuid,1,'human_edit',1,
         repeat('a',64),'{}',$3::uuid)`,
      [ids.roleBrainVersionId, ids.roleBrainId, ids.memberId],
    );
    await owner.query(
      `insert into app.company_brain_versions(
         id,company_brain_id,version_number,source,schema_version,
         content_checksum,section_coverage_json,created_by_member_id
       ) values($1::uuid,$2::uuid,1,'human_edit',1,
         repeat('b',64),'{}',$3::uuid)`,
      [ids.companyBrainVersionId, ids.companyBrainId, ids.memberId],
    );
    let ordinal = 0;
    for (const run of Object.values(ids.runs)) {
      ordinal += 1;
      await owner.query(
        `insert into app.strategy_versions(
           id,strategy_id,version_number,source,role_brain_version_id,
           company_brain_version_id,filters_json,filters_display_text,
           criteria_display_text,change_reason,created_by_member_id,
           schema_version,role_id,company_id,content_checksum
         ) values($1::uuid,$2::uuid,1,'human_edit',$3::uuid,$4::uuid,
           '{}','Synthetic filters','Synthetic criteria',
           'A5-07 concurrency fixture',$5::uuid,1,$6::uuid,$7::uuid,
           repeat('a',64))`,
        [
          run.strategyVersionId,
          run.strategyId,
          ids.roleBrainVersionId,
          ids.companyBrainVersionId,
          ids.memberId,
          run.roleId,
          ids.companyId,
        ],
      );
      await owner.query(
        `insert into app.strategy_approvals(
           id,strategy_version_id,approved_by_member_id,approved_at,
           approval_schema_version,strategy_id,role_id,company_id,
           strategy_content_checksum
         ) values($1::uuid,$2::uuid,$3::uuid,now(),2,$4::uuid,$5::uuid,
           $6::uuid,repeat('a',64))`,
        [
          run.approvalId,
          run.strategyVersionId,
          ids.memberId,
          run.strategyId,
          run.roleId,
          ids.companyId,
        ],
      );
      await owner.query(
        `insert into app.sourcing_runs(
           id,role_id,run_number,source,strategy_version_id,
           role_brain_version_id,company_brain_version_id,
           requested_batch_size,status,returned_count,
           requested_by_member_id,started_at
         ) values($1::uuid,$2::uuid,1,'crust_search',$3::uuid,$4::uuid,
           $5::uuid,100,'evaluating',1,$6::uuid,now()-interval '1 hour')`,
        [
          run.runId,
          run.roleId,
          run.strategyVersionId,
          ids.roleBrainVersionId,
          ids.companyBrainVersionId,
          ids.memberId,
        ],
      );
      await owner.query(
        `insert into app.outbox_events(
           id,aggregate_type,aggregate_id,event_type,payload_json,
           payload_schema_version,idempotency_key,correlation_id
         ) values(
           $1::uuid,'sourcing_run',$2::uuid,
           'provena/sourcing-run.execute.requested.v1',
           pg_catalog.jsonb_build_object(
             'schemaVersion',1,'recordId',$2::uuid,'outboxEventId',$1::uuid,
             'companyId',$3::uuid,'roleId',$4::uuid,'candidacyId',null,
             'correlationId',$5::uuid,'causationId',null
           ),1,$6::text,$5::uuid
         )`,
        [
          run.outboxId,
          run.runId,
          ids.companyId,
          run.roleId,
          run.correlationId,
          `sourcing:run:${run.runId}:generation:1:initial`,
        ],
      );
      await owner.query(
        `insert into app.job_runs(
           id,job_type,workload_lane,subject_type,subject_id,status,
           attempt_number,idempotency_key,input_json,correlation_id,
           trigger_kind,workflow_outbox_event_id
         ) values($1::uuid,'execute-sourcing-run-v1','bulk','sourcing_run',
           $2::uuid,'pending',1,$3::text,
           pg_catalog.jsonb_build_object(
             'companyId',$4::uuid,'roleId',$5::uuid,'sourcingRunId',$2::uuid
           ),$6::uuid,'sourcing_run_initial',$7::uuid)`,
        [
          run.jobId,
          run.runId,
          `sourcing.run:${run.runId}:generation:1`,
          ids.companyId,
          run.roleId,
          run.correlationId,
          run.outboxId,
        ],
      );
      await owner.query(
        `insert into app.sourcing_run_jobs(
           job_run_id,sourcing_run_id,role_id,company_id,strategy_id,
           strategy_version_id,strategy_approval_id,strategy_content_checksum,
           strategy_grounding_checksum,strategy_root_lock_version,role_brain_id,
           role_brain_version_id,role_brain_content_checksum,role_brain_lock_version,
           company_brain_id,company_brain_version_id,company_brain_content_checksum,
           company_brain_lock_version,requester_member_id,initial_outbox_event_id,
           request_schema_version,sourcing_contract_version,run_policy_version,
           scoring_policy_version,thresholds_version,search_cost_policy_version,
           as_of_date_utc,api_version,compiler_id,filters_schema_version,
           criteria_schema_version,mapping_contract_id,filter_hash,request_hash,
           projection_hash,exclusion_hash,exclusion_count,
           provider_exclusion_maximum,serialized_request_bytes,
           capability_context_schema_version,capability_context_json,
           capability_context_checksum,search_admission_proof_json,
           search_admission_proof_checksum,indexed_value_checks_json,
           indexed_value_checks_checksum,scoring_cost_policy_id,
           scoring_maximum_milli_credits,initial_search_credit_ceiling_milli,
           authorized_search_credit_ceiling_milli,automatic_replacement_requests,
           member_replacement_requests_maximum,work_generation,authorized_scoring_ceiling_milli_usd
         ) values(
           $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,
           repeat('a',64),repeat('b',64),0,$8::uuid,$9::uuid,repeat('c',64),0,
           $10::uuid,$11::uuid,repeat('d',64),0,$12::uuid,$13::uuid,
           1,1,1,1,1,1,current_date,'2025-11-01',
           'strategy-crustdata-compiler-v2',2,1,
           'crust-person-search-2025-11-01.strategy-filters-v2',
           repeat('e',64),repeat('f',64),repeat('1',64),repeat('2',64),0,5000,
           100,1,'{}',repeat('3',64),'{}',repeat('4',64),'[]',repeat('5',64),
           'openai-gpt-5.6-terra-2026-09-09-v1',17600,1000,1000,0,1,1,17600
         )`,
        [
          run.jobId,
          run.runId,
          run.roleId,
          ids.companyId,
          run.strategyId,
          run.strategyVersionId,
          run.approvalId,
          ids.roleBrainId,
          ids.roleBrainVersionId,
          ids.companyBrainId,
          ids.companyBrainVersionId,
          ids.memberId,
          run.outboxId,
        ],
      );
      await owner.query(
        `insert into app.sourcing_search_receipts(
           id,sourcing_run_id,job_run_id,provider_attempt_id,
           provider_connection_id,generation,schema_version,api_version,
           request_hash,response_checksum,response_bytes,returned_count,
           provider_total_count,normalized_response_json,selected_for_ingestion,
           ingestion_state,next_ordinal,ingested_count,quarantined_count,
           observed_at,completed_at
         ) values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,1,1,
           '2025-11-01',repeat('f',64),repeat('e',64),100,1,1,'{}',true,
           'completed',1,1,0,now(),now())`,
        [
          run.receiptId,
          run.runId,
          run.jobId,
          randomUUID(),
          ids.crustConnectionId,
        ],
      );
      await owner.query(
        `insert into app.sourcing_search_profile_references(
           id,sourcing_run_id,receipt_id,receipt_row_id,provider_rank,
           person_id,profile_snapshot_id
         ) values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,
           $6::uuid,$7::uuid)`,
        [
          run.referenceId,
          run.runId,
          run.receiptId,
          run.receiptRowId,
          ordinal,
          run.personId,
          run.profileId,
        ],
      );
    }
    await owner.query("reset role");
    await owner.query("set local session_replication_role=origin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.contact_safety_subjects(
         company_id,subject_kind,subject_key
       )
       select $1::uuid,'person',person_id::text
       from pg_catalog.unnest($2::uuid[]) people(person_id)`,
      [ids.companyId, people],
    );
    await owner.query("commit");
    await owner.query("set role provena_migrator");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    await owner.query("set role provena_migrator").catch(() => undefined);
    throw error;
  }
}

async function removeFixture(owner: Client, ids: Fixture): Promise<void> {
  const runIds = Object.values(ids.runs).map((run) => run.runId);
  const roleIds = [
    ...Object.values(ids.runs).map((run) => run.roleId),
    ids.otherRoleId,
  ];
  const personIds = Object.values(ids.runs).map((run) => run.personId);
  const profileIds = Object.values(ids.runs).map((run) => run.profileId);
  const jobIds = Object.values(ids.runs).map((run) => run.jobId);
  const outboxIds = Object.values(ids.runs).map((run) => run.outboxId);
  const approvalIds = Object.values(ids.runs).map((run) => run.approvalId);
  const strategyVersionIds = Object.values(ids.runs).map(
    (run) => run.strategyVersionId,
  );
  await owner.query("reset role");
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role=replica");
    await owner.query("set local role provena_migrator");
    const deletions: readonly [string, unknown[]][] = [
      ["delete from app.audit_events where member_id=$1::uuid", [ids.memberId]],
      [
        "delete from app.idempotency_records where scope=$1::text",
        [`sourcing_surface_override:${ids.memberId}`],
      ],
      [
        "delete from app.sourcing_run_continuations where sourcing_run_id=any($1::uuid[])",
        [runIds],
      ],
      [
        "delete from app.sourcing_evaluation_work_items where sourcing_run_id=any($1::uuid[])",
        [runIds],
      ],
      [
        "delete from app.contact_safety_checks where company_id=$1::uuid",
        [ids.companyId],
      ],
      [
        "delete from app.sourcing_run_results where sourcing_run_id=any($1::uuid[])",
        [runIds],
      ],
      ["delete from app.messages where company_id=$1::uuid", [ids.companyId]],
      [
        "delete from app.conversations where company_id=$1::uuid",
        [ids.companyId],
      ],
      [
        "delete from app.candidate_state_events where role_id=any($1::uuid[])",
        [roleIds],
      ],
      ["delete from app.candidacies where role_id=any($1::uuid[])", [roleIds]],
      [
        "delete from app.suppression_events where suppression_id in(select id from app.company_suppressions where company_id=$1::uuid)",
        [ids.companyId],
      ],
      [
        "delete from app.company_suppression_identifiers where company_id=$1::uuid",
        [ids.companyId],
      ],
      [
        "delete from app.company_suppressions where company_id=$1::uuid",
        [ids.companyId],
      ],
      [
        "delete from app.contact_safety_subjects where company_id=$1::uuid",
        [ids.companyId],
      ],
      [
        "delete from app.sourcing_search_profile_references where sourcing_run_id=any($1::uuid[])",
        [runIds],
      ],
      [
        "delete from app.person_profile_snapshots where id=any($1::uuid[])",
        [profileIds],
      ],
      [
        "delete from app.sourcing_search_receipts where sourcing_run_id=any($1::uuid[])",
        [runIds],
      ],
      [
        "delete from app.sourcing_run_jobs where sourcing_run_id=any($1::uuid[])",
        [runIds],
      ],
      ["delete from app.job_runs where id=any($1::uuid[])", [jobIds]],
      ["delete from app.outbox_events where id=any($1::uuid[])", [outboxIds]],
      ["delete from app.sourcing_runs where id=any($1::uuid[])", [runIds]],
      [
        "delete from app.strategy_approvals where id=any($1::uuid[])",
        [approvalIds],
      ],
      [
        "delete from app.strategy_versions where id=any($1::uuid[])",
        [strategyVersionIds],
      ],
      [
        "delete from app.role_brain_versions where id=$1::uuid",
        [ids.roleBrainVersionId],
      ],
      [
        "delete from app.company_brain_versions where id=$1::uuid",
        [ids.companyBrainVersionId],
      ],
      [
        "delete from app.person_identifiers where person_id=any($1::uuid[])",
        [personIds],
      ],
      ["delete from app.people where id=any($1::uuid[])", [personIds]],
      [
        "delete from app.provider_connections where id=any($1::uuid[])",
        [[ids.instantlyConnectionId, ids.crustConnectionId]],
      ],
      ["delete from app.roles where id=any($1::uuid[])", [roleIds]],
      ["delete from app.companies where id=$1::uuid", [ids.companyId]],
      ["delete from app.members where id=$1::uuid", [ids.memberId]],
    ];
    for (const [query, values] of deletions) await owner.query(query, values);
    await owner.query("reset role");
    await owner.query("set local session_replication_role=origin");
    await owner.query("delete from auth.users where id=$1::uuid", [
      ids.authUserId,
    ]);
    await owner.query("commit");
    await owner.query("set role provena_migrator");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    await owner.query("set role provena_migrator").catch(() => undefined);
    throw error;
  }
}

async function surface(client: Client, run: RunFixture) {
  const result = await client.query<{ response: Record<string, unknown> }>(
    `select private.surface_sourcing_run_results($1::uuid,1,50,$2::uuid)
       response`,
    [run.runId, run.correlationId],
  );
  return result.rows[0]?.response;
}

async function completeRun(owner: Client, runId: string): Promise<void> {
  await owner.query(
    `update app.sourcing_runs set status='completed',completed_at=now()
     where id=$1::uuid`,
    [runId],
  );
}

async function verifySuppressionGuardRace(
  first: Client,
  second: Client,
  observer: Client,
  ids: Fixture,
  firstPid: number,
  secondPid: number,
): Promise<void> {
  const run = ids.runs.suppression;
  await first.query("begin");
  const suppression = await first.query<{
    outcome: string;
    suppression_id: string;
  }>(
    `select outcome,suppression_id::text from private.apply_company_suppression(
       $1::uuid,$2::uuid,$3::uuid,'A5-07 race suppression','manual',
       'a507_concurrency_fixture',$4::jsonb,now(),$5::uuid
     )`,
    [
      ids.memberId,
      ids.authUserId,
      ids.companyId,
      JSON.stringify([
        {
          kind: "linkedin_url",
          normalizedValue: ids.suppressionLinkedInUrl,
          rawValue: ids.suppressionLinkedInUrl,
        },
      ]),
      randomUUID(),
    ],
  );
  assert.equal(suppression.rows[0]?.outcome, "created", failureMessage);
  await second.query("begin");
  const pendingSurface = surface(second, run);
  await requireBlockedBy(
    observer,
    secondPid,
    firstPid,
    "Company suppression guard did not fence surfacing",
  );
  await first.query("commit");
  const response = await pendingSurface;
  assert.equal(response?.outcome, "completed", failureMessage);
  await second.query("commit");
  const evidence = await observer.query<{
    eligibility: string;
    matched_suppression_id: string;
    outcome: string;
  }>(
    `select result_row.eligibility,check_row.outcome,
       check_row.matched_suppression_id::text
     from app.sourcing_run_results result_row
     join app.contact_safety_checks check_row
       on check_row.id=result_row.contact_safety_check_id
     where result_row.sourcing_run_id=$1::uuid`,
    [run.runId],
  );
  assert.deepEqual(evidence.rows[0], {
    eligibility: "suppressed",
    matched_suppression_id: suppression.rows[0]?.suppression_id,
    outcome: "blocked",
  });
  await completeRun(observer, run.runId);
}

async function verifyContactProofRace(
  first: Client,
  second: Client,
  observer: Client,
  ids: Fixture,
  firstPid: number,
  secondPid: number,
): Promise<void> {
  const run = ids.runs.contact;
  await first.query("begin");
  await first.query(
    `select 1 from app.contact_safety_subjects
     where company_id=$1::uuid and subject_kind='person'
       and subject_key=$2::text for update`,
    [ids.companyId, run.personId],
  );
  await first.query(
    `insert into app.messages(
       id,conversation_id,company_id,role_id,candidacy_id,person_id,
       channel,direction,sender_actor_kind,sender_provider_connection_id,
       body_text,provider_connection_id,delivery_status,sent_at,occurred_at
     ) values(
       $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,
       'email','outbound','provider',$7::uuid,'Synthetic racing contact.',
       $7::uuid,'sent',now(),now()
     )`,
    [
      ids.contactMessageId,
      ids.contactConversationId,
      ids.companyId,
      ids.otherRoleId,
      ids.contactCandidacyId,
      run.personId,
      ids.instantlyConnectionId,
    ],
  );
  await second.query("begin");
  const pendingSurface = surface(second, run);
  await requireBlockedBy(
    observer,
    secondPid,
    firstPid,
    "contact-safety proof did not fence surfacing",
  );
  await first.query("commit");
  const response = await pendingSurface;
  assert.equal(response?.outcome, "completed", failureMessage);
  await second.query("commit");
  const evidence = await observer.query<{
    candidacy_id: string | null;
    eligibility: string;
    outcome: string;
    recent_contact_message_id: string;
    work_count: string;
  }>(
    `select result_row.eligibility,result_row.candidacy_id::text,
       check_row.outcome,check_row.recent_contact_message_id::text,
       (select count(*)::text from app.sourcing_evaluation_work_items work_row
         where work_row.sourcing_run_result_id=result_row.id) work_count
     from app.sourcing_run_results result_row
     join app.contact_safety_checks check_row
       on check_row.id=result_row.contact_safety_check_id
     where result_row.sourcing_run_id=$1::uuid`,
    [run.runId],
  );
  assert.deepEqual(evidence.rows[0], {
    candidacy_id: null,
    eligibility: "recent_contact",
    outcome: "blocked",
    recent_contact_message_id: ids.contactMessageId,
    work_count: "0",
  });
  await completeRun(observer, run.runId);
}

async function verifyInitialEventAtomicity(
  first: Client,
  second: Client,
  observer: Client,
  ids: Fixture,
  firstPid: number,
  secondPid: number,
): Promise<void> {
  const run = ids.runs.atomic;
  await first.query("begin");
  const created = await surface(first, run);
  assert.equal(created?.advancedCount, 1, failureMessage);
  await second.query("begin");
  const pendingReplay = surface(second, run);
  await requireBlockedBy(
    observer,
    secondPid,
    firstPid,
    "initial sourcing event transaction did not remain atomic",
  );
  const invisible = await observer.query<{ artifact_count: string }>(
    `select (
       (select count(*) from app.sourcing_run_results where sourcing_run_id=$1::uuid)+
       (select count(*) from app.contact_safety_checks where role_id=$2::uuid)+
       (select count(*) from app.sourcing_evaluation_work_items where sourcing_run_id=$1::uuid)+
       (select count(*) from app.candidate_state_events
         where role_id=$2::uuid and source_type='sourcing_run_result')
     )::text artifact_count`,
    [run.runId, run.roleId],
  );
  assert.equal(invisible.rows[0]?.artifact_count, "0", failureMessage);
  await first.query("commit");
  const replay = await pendingReplay;
  assert.equal(replay?.advancedCount, 0, failureMessage);
  await second.query("commit");
  const evidence = await observer.query<{
    candidacy_count: string;
    check_count: string;
    event_count: string;
    result_count: string;
    work_count: string;
  }>(
    `select
       (select count(*)::text from app.sourcing_run_results
         where sourcing_run_id=$1::uuid and eligibility='eligible') result_count,
       (select count(*)::text from app.candidacies
         where role_id=$2::uuid and person_id=$3::uuid) candidacy_count,
       (select count(*)::text from app.candidate_state_events
         where role_id=$2::uuid and source_type='sourcing_run_result') event_count,
       (select count(*)::text from app.contact_safety_checks
         where role_id=$2::uuid and outcome='allowed') check_count,
       (select count(*)::text from app.sourcing_evaluation_work_items
         where sourcing_run_id=$1::uuid) work_count`,
    [run.runId, run.roleId, run.personId],
  );
  assert.deepEqual(evidence.rows[0], {
    candidacy_count: "1",
    check_count: "1",
    event_count: "1",
    result_count: "1",
    work_count: "1",
  });
  await completeRun(observer, run.runId);
}

async function verifyOverrideContinuationRace(
  first: Client,
  second: Client,
  observer: Client,
  ids: Fixture,
  firstPid: number,
  secondPid: number,
): Promise<void> {
  const run = ids.runs.override;
  const surfaced = await surface(observer, run);
  assert.equal(surfaced?.advancedCount, 1, failureMessage);
  await completeRun(observer, run.runId);
  const proof = await observer.query<{
    check_id: string;
    completion_revision: string;
    message_id: string;
    result_id: string;
    state_token: string;
  }>(
    `select result_row.id::text result_id,
       result_row.contact_safety_check_id::text check_id,
       check_row.recent_contact_message_id::text message_id,
       run_row.completion_revision::text completion_revision,
       private.sourcing_surface_state_token(
         result_row.id,result_row.contact_safety_check_id
       ) state_token
     from app.sourcing_run_results result_row
     join app.sourcing_runs run_row on run_row.id=result_row.sourcing_run_id
     join app.contact_safety_checks check_row
       on check_row.id=result_row.contact_safety_check_id
     where result_row.sourcing_run_id=$1::uuid
       and result_row.eligibility='recent_contact'`,
    [run.runId],
  );
  assert.equal(
    proof.rows[0]?.message_id,
    ids.overrideMessageId,
    failureMessage,
  );
  const exactProof = proof.rows[0];
  assert.notEqual(exactProof, undefined, failureMessage);
  const idempotencyKey = randomUUID();
  const correlationId = randomUUID();
  const parameters = [
    ids.memberId,
    ids.authUserId,
    run.roleId,
    ids.companyId,
    run.runId,
    exactProof?.result_id,
    run.personId,
    exactProof?.check_id,
    exactProof?.message_id,
    exactProof?.state_token,
    "A5-07 exact proof concurrency confirmation",
    idempotencyKey,
    correlationId,
  ];
  const confirm = async (client: Client) =>
    (
      await client.query<{ response: Record<string, unknown> }>(
        `select private.confirm_recent_contact_override(
           $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,
           $7::uuid,$8::uuid,$9::uuid,$10::text,$11::text,$12::uuid,$13::uuid
         ) response`,
        parameters,
      )
    ).rows[0]?.response;

  await first.query("begin");
  const confirmed = await confirm(first);
  assert.equal(confirmed?.outcome, "confirmed", failureMessage);
  assert.equal(confirmed?.continued, true, failureMessage);
  await second.query("begin");
  const pendingReplay = confirm(second);
  await requireBlockedBy(
    observer,
    secondPid,
    firstPid,
    "override continuation did not serialize exact replay",
  );
  const invisible = await observer.query<{
    candidacy_count: string;
    continuation_count: string;
    eligibility: string;
    overridden_check_count: string;
    run_status: string;
    work_count: string;
  }>(
    `select
       (select status::text from app.sourcing_runs where id=$1::uuid) run_status,
       (select eligibility from app.sourcing_run_results where id=$2::uuid) eligibility,
       (select count(*)::text from app.sourcing_run_continuations
         where sourcing_run_id=$1::uuid) continuation_count,
       (select count(*)::text from app.candidacies
         where role_id=$3::uuid and person_id=$4::uuid) candidacy_count,
       (select count(*)::text from app.contact_safety_checks
         where overridden_check_id=$5::uuid) overridden_check_count,
       (select count(*)::text from app.sourcing_evaluation_work_items
         where sourcing_run_id=$1::uuid) work_count`,
    [
      run.runId,
      exactProof?.result_id,
      run.roleId,
      run.personId,
      exactProof?.check_id,
    ],
  );
  assert.deepEqual(invisible.rows[0], {
    candidacy_count: "0",
    continuation_count: "0",
    eligibility: "recent_contact",
    overridden_check_count: "0",
    run_status: "completed",
    work_count: "0",
  });
  await first.query("commit");
  const replayed = await pendingReplay;
  assert.equal(replayed?.outcome, "replayed", failureMessage);
  assert.equal(replayed?.candidacyId, confirmed?.candidacyId, failureMessage);
  assert.equal(
    replayed?.contactSafetyCheckId,
    confirmed?.contactSafetyCheckId,
    failureMessage,
  );
  await second.query("commit");
  const evidence = await observer.query<{
    allowance: string;
    candidacy_count: string;
    continuation_count: string;
    eligibility: string;
    event_count: string;
    next_revision: string;
    overridden_check_count: string;
    previous_net_new_count: number;
    previous_qualified_count: number;
    previous_returned_count: number;
    previous_revision: string;
    revision: string;
    run_status: string;
    work_count: string;
  }>(
    `select
       (select status::text from app.sourcing_runs where id=$1::uuid) run_status,
       (select completion_revision::text from app.sourcing_runs where id=$1::uuid) revision,
       (select eligibility from app.sourcing_run_results where id=$2::uuid) eligibility,
       (select count(*)::text from app.sourcing_run_continuations
         where sourcing_run_id=$1::uuid) continuation_count,
       (select previous_completion_revision::text
        from app.sourcing_run_continuations
        where sourcing_run_id=$1::uuid) previous_revision,
       (select next_completion_revision::text
        from app.sourcing_run_continuations
        where sourcing_run_id=$1::uuid) next_revision,
       (select previous_returned_count from app.sourcing_run_continuations
        where sourcing_run_id=$1::uuid) previous_returned_count,
       (select previous_net_new_count from app.sourcing_run_continuations
        where sourcing_run_id=$1::uuid) previous_net_new_count,
       (select previous_qualified_count from app.sourcing_run_continuations
        where sourcing_run_id=$1::uuid) previous_qualified_count,
       (select bounded_scoring_allowance_milli::text
        from app.sourcing_run_continuations
        where sourcing_run_id=$1::uuid) allowance,
       (select count(*)::text from app.candidacies
         where role_id=$3::uuid and person_id=$4::uuid) candidacy_count,
       (select count(*)::text from app.candidate_state_events
         where role_id=$3::uuid and source_type='sourcing_run_result'
           and source_id=$2::uuid) event_count,
       (select count(*)::text from app.contact_safety_checks
         where overridden_check_id=$5::uuid) overridden_check_count,
       (select count(*)::text from app.sourcing_evaluation_work_items
         where sourcing_run_id=$1::uuid) work_count`,
    [
      run.runId,
      exactProof?.result_id,
      run.roleId,
      run.personId,
      exactProof?.check_id,
    ],
  );
  assert.deepEqual(evidence.rows[0], {
    allowance: "176",
    candidacy_count: "1",
    continuation_count: "1",
    eligibility: "eligible",
    event_count: "1",
    next_revision: (
      BigInt(exactProof?.completion_revision ?? "0") + 1n
    ).toString(),
    overridden_check_count: "1",
    previous_net_new_count: 0,
    previous_qualified_count: 0,
    previous_returned_count: 1,
    previous_revision: exactProof?.completion_revision,
    revision: (BigInt(exactProof?.completion_revision ?? "0") + 1n).toString(),
    run_status: "evaluating",
    work_count: "1",
  });
}

async function verifyIdentityRace(
  first: Client,
  second: Client,
  observer: Client,
  firstPid: number,
  secondPid: number,
): Promise<void> {
  const personId = randomUUID();
  const unusedPersonId = randomUUID();
  const linkedinUrl = `linkedin.com/in/a507-identity-${randomUUID()}`;
  try {
    await first.query("begin");
    await first.query(
      "select private.lock_person_identity_subjects(null,null,$1::text)",
      [linkedinUrl],
    );
    await first.query(
      "insert into app.people(id,full_name) values($1::uuid,'A5-07 race winner')",
      [personId],
    );
    await first.query(
      `insert into app.person_identifiers(
         person_id,kind,provider_connection_id,raw_value,normalized_value,
         is_primary,first_seen_at,last_seen_at
       ) values($1::uuid,'linkedin_url',null,$2::text,$2::text,true,now(),now())`,
      [personId, linkedinUrl],
    );
    await second.query("begin");
    const competingLock = second.query(
      "select private.lock_person_identity_subjects(null,null,$1::text)",
      [linkedinUrl],
    );
    await requireBlockedBy(
      observer,
      secondPid,
      firstPid,
      "canonical identity lock did not serialize writers",
    );
    await first.query("commit");
    await competingLock;
    const resolved = await second.query<{ person_id: string }>(
      `select person_id::text from app.person_identifiers
       where kind='linkedin_url' and provider_connection_id is null
         and normalized_value=$1::text for update`,
      [linkedinUrl],
    );
    assert.deepEqual(
      resolved.rows.map((row) => row.person_id),
      [personId],
      failureMessage,
    );
    assert.notEqual(personId, unusedPersonId, failureMessage);
    await second.query("commit");
  } finally {
    await Promise.allSettled([
      first.query("rollback"),
      second.query("rollback"),
    ]);
    await observer.query(
      "delete from app.person_identifiers where normalized_value=$1::text",
      [linkedinUrl],
    );
    await observer.query(
      "delete from app.person_identity_subjects where normalized_value=$1::text",
      [linkedinUrl],
    );
    await observer.query("delete from app.people where id=any($1::uuid[])", [
      [personId, unusedPersonId],
    ]);
  }
}

export async function verifySourcingSurfaceConcurrency(
  connectionString: string,
): Promise<void> {
  const first = databaseClient(connectionString, "a507-concurrency-first");
  const second = databaseClient(connectionString, "a507-concurrency-second");
  const observer = databaseClient(
    connectionString,
    "a507-concurrency-observer",
  );
  const ids = fixture();
  let fixtureOwned = false;
  let observerConnected = false;
  let stage: SourcingSurfaceStage = "connect";
  let failureInFlight = false;
  try {
    await Promise.all([
      first.connect(),
      second.connect(),
      observer.connect().then(() => {
        observerConnected = true;
      }),
    ]);
    await Promise.all([
      first.query("set role provena_migrator"),
      second.query("set role provena_migrator"),
      observer.query("set role provena_migrator"),
    ]);
    await Promise.all([
      first.query("set statement_timeout='10s'"),
      second.query("set statement_timeout='10s'"),
      observer.query("set statement_timeout='10s'"),
    ]);
    const [firstPid, secondPid] = await Promise.all([
      processId(first),
      processId(second),
    ]);

    stage = "identity-race";
    await verifyIdentityRace(first, second, observer, firstPid, secondPid);
    stage = "fixture";
    await createFixture(observer, ids);
    fixtureOwned = true;
    stage = "suppression-guard-race";
    await verifySuppressionGuardRace(
      first,
      second,
      observer,
      ids,
      firstPid,
      secondPid,
    );
    stage = "contact-proof-race";
    await verifyContactProofRace(
      first,
      second,
      observer,
      ids,
      firstPid,
      secondPid,
    );
    stage = "initial-event-atomicity";
    await verifyInitialEventAtomicity(
      first,
      second,
      observer,
      ids,
      firstPid,
      secondPid,
    );
    stage = "override-continuation-race";
    await verifyOverrideContinuationRace(
      first,
      second,
      observer,
      ids,
      firstPid,
      secondPid,
    );
    console.log(
      "A5-07 two-connection races passed: identity, Company suppression, contact proof, initial event atomicity, and override continuation.",
    );
  } catch (caught) {
    failureInFlight = true;
    console.error(
      formatSourcingSurfaceFailure(stage, describeCaughtDiagnostic(caught)),
    );
    throw caught;
  } finally {
    await Promise.allSettled([
      first.query("rollback"),
      second.query("rollback"),
    ]);
    if (observerConnected && fixtureOwned)
      await cleanUpWithoutOutranking(() => removeFixture(observer, ids), {
        failureInFlight,
        report: (described) =>
          console.error(formatSourcingSurfaceFailure("cleanup", described)),
      });
    await Promise.allSettled([first.end(), second.end(), observer.end()]);
  }
}

export async function runSourcingSurfaceConcurrencyCli(
  arguments_: readonly string[],
): Promise<number> {
  if (
    arguments_.length !== 1 ||
    !arguments_[0]?.startsWith("--database-url=")
  ) {
    console.error(
      "Usage: tsx scripts/local/verify-sourcing-surface-concurrency.ts --database-url=<isolated-loopback-url>",
    );
    return 2;
  }
  const databaseUrl = parseIsolatedUrl(arguments_[0].slice(15));
  if (databaseUrl === null) {
    console.error(
      `${failureMessage} Use an explicit isolated loopback database outside port ${sharedLocalDatabasePort}.`,
    );
    return 2;
  }
  try {
    await verifySourcingSurfaceConcurrency(databaseUrl);
    return 0;
  } catch (error: unknown) {
    console.error(error);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runSourcingSurfaceConcurrencyCli(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
  );
}
