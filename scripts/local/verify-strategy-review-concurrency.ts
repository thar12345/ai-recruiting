import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";
import { localWebDatabaseUrl } from "./environment.js";
import { describeCaughtDiagnostic } from "./cleanup-diagnostics.ts";

const failureMessage = "Local Strategy review concurrency verification failed.";
const sourceText = "Strong engineering experience.";
const editReason = "Require principal-level engineering experience.";
const baseFilters = {
  schemaVersion: 1,
  root: {
    id: "root",
    kind: "all",
    children: [
      {
        id: "title",
        kind: "text",
        field: "current_title",
        match: "phrase",
        polarity: "include",
        value: "Engineer",
      },
    ],
  },
  hardConstraints: [],
} as const;
const editedFilters = {
  ...baseFilters,
  root: {
    ...baseFilters.root,
    children: [
      {
        ...baseFilters.root.children[0],
        value: "Principal Engineer",
      },
    ],
  },
} as const;
const criteria = {
  schemaVersion: 1,
  items: [
    {
      id: "engineering_fit",
      label: "Engineering fit",
      description: sourceText,
      effect: "positive",
      magnitude: 3,
      weightLabel: "high",
      hardConstraintFilterIds: [],
      ordinal: 0,
    },
  ],
} as const;
const companyBrainManifest = {
  what_they_do: {
    coverage: "unknown",
    provenance: "cpl_edited",
    researched_at: null,
    human_edit_reason: "No verified fact.",
  },
  stage_and_funding: {
    coverage: "unknown",
    provenance: "cpl_edited",
    researched_at: null,
    human_edit_reason: "No verified fact.",
  },
  competitor: {
    coverage: "unknown",
    provenance: "cpl_edited",
    researched_at: null,
    human_edit_reason: "No verified fact.",
  },
  talent_source: {
    coverage: "unknown",
    provenance: "cpl_edited",
    researched_at: null,
    human_edit_reason: "No verified fact.",
  },
  selling_point: {
    coverage: "unknown",
    provenance: "cpl_edited",
    researched_at: null,
    human_edit_reason: "No verified fact.",
  },
} as const;

interface FixtureIds {
  readonly approvalLoserCorrelationId: string;
  readonly approvalLoserIdempotencyKey: string;
  readonly approvalWinnerCorrelationId: string;
  readonly approvalWinnerIdempotencyKey: string;
  readonly authUserId: string;
  readonly companyBrainId: string;
  readonly companyBrainVersionId: string;
  readonly companyId: string;
  readonly generationCorrelationId: string;
  readonly generationExecutionClaimToken: string;
  readonly generationPromptId: string;
  readonly generationRequestIdempotencyKey: string;
  readonly editLoserCorrelationId: string;
  readonly editLoserIdempotencyKey: string;
  readonly editWinnerCorrelationId: string;
  readonly editWinnerIdempotencyKey: string;
  readonly memberId: string;
  readonly roleBrainApprovalId: string;
  readonly roleBrainId: string;
  readonly roleBrainItemId: string;
  readonly roleBrainVersionId: string;
  readonly roleId: string;
  readonly strategyId: string;
  readonly strategyVersionId: string;
}

interface StrategyFixture {
  readonly contentChecksum: string;
  readonly ids: FixtureIds;
}

interface EditStrategyRow {
  readonly content_checksum: string | null;
  readonly feedback_event_id: string | null;
  readonly grounding_checksum: string | null;
  readonly outcome: string;
  readonly replayed: boolean;
  readonly strategy_id: string | null;
  readonly strategy_root_lock_version: string | null;
  readonly strategy_version_id: string | null;
  readonly strategy_version_number: string | null;
}

interface ApproveStrategyRow {
  readonly approval_id: string | null;
  readonly approved_at: string | null;
  readonly outcome: string;
  readonly replayed: boolean;
  readonly strategy_id: string | null;
  readonly strategy_root_lock_version: string | null;
  readonly strategy_version_id: string | null;
  readonly strategy_version_number: string | null;
}

interface RootRow {
  readonly current_version_id: string | null;
  readonly latest_approved_version_id: string | null;
  readonly lock_version: string;
}

interface VersionRow {
  readonly content_checksum: string | null;
  readonly creation_channel: string | null;
  readonly criteria_count: string;
  readonly feedback_count: string;
  readonly grounding_checksum: string | null;
  readonly id: string;
  readonly parent_version_id: string | null;
  readonly reason_text: string | null;
  readonly source_count: string;
  readonly version_number: string;
}

interface ApprovalRow {
  readonly approved_by_member_id: string;
  readonly id: string;
  readonly strategy_content_checksum: string | null;
  readonly strategy_version_id: string;
}

interface FeedbackRow {
  readonly actor_member_id: string | null;
  readonly base_strategy_version_id: string | null;
  readonly change_kind: string | null;
  readonly id: string;
  readonly reason_text: string | null;
  readonly source_id: string | null;
  readonly source_type: string | null;
  readonly strategy_edit_schema_version: string | null;
  readonly strategy_version_id: string | null;
}

interface IdempotencyRow {
  readonly idempotency_key: string;
  readonly resource_id: string | null;
  readonly resource_type: string | null;
  readonly response_lock_version: string | null;
  readonly response_outcome: string | null;
  readonly scope: string;
  readonly status: string;
}

interface AuditRow {
  readonly action: string;
  readonly correlation_id: string | null;
  readonly request_id: string | null;
  readonly resource_id: string | null;
}

interface PersistedState {
  readonly approvals: readonly ApprovalRow[];
  readonly audits: readonly AuditRow[];
  readonly feedback: readonly FeedbackRow[];
  readonly idempotency: readonly IdempotencyRow[];
  readonly root: RootRow;
  readonly versions: readonly VersionRow[];
}

function fail(): never {
  throw new Error(failureMessage);
}

function runtimeClient(applicationName: string): Client {
  return new Client({
    application_name: applicationName,
    connectionString: localWebDatabaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
}

function fixtureIds(): FixtureIds {
  return {
    approvalLoserCorrelationId: randomUUID(),
    approvalLoserIdempotencyKey: randomUUID(),
    approvalWinnerCorrelationId: randomUUID(),
    approvalWinnerIdempotencyKey: randomUUID(),
    authUserId: randomUUID(),
    companyBrainId: randomUUID(),
    companyBrainVersionId: randomUUID(),
    companyId: randomUUID(),
    generationCorrelationId: randomUUID(),
    generationExecutionClaimToken: randomUUID(),
    generationPromptId: randomUUID(),
    generationRequestIdempotencyKey: randomUUID(),
    editLoserCorrelationId: randomUUID(),
    editLoserIdempotencyKey: randomUUID(),
    editWinnerCorrelationId: randomUUID(),
    editWinnerIdempotencyKey: randomUUID(),
    memberId: randomUUID(),
    roleBrainApprovalId: randomUUID(),
    roleBrainId: randomUUID(),
    roleBrainItemId: randomUUID(),
    roleBrainVersionId: randomUUID(),
    roleId: randomUUID(),
    strategyId: randomUUID(),
    strategyVersionId: randomUUID(),
  };
}

function commandScopes(ids: FixtureIds): readonly string[] {
  return [
    `strategy.approve:${ids.memberId}:${ids.strategyId}`,
    `strategy.edit:${ids.memberId}:${ids.strategyId}`,
  ];
}

async function requireReadyTopology(
  runtime: Parameters<typeof verifyLocalSupabaseTopology>[0],
): Promise<void> {
  const topology = await verifyLocalSupabaseTopology(runtime);
  if (!("state" in topology) || topology.state !== "ready") fail();
}

async function requireBlockedBy(
  observer: Client,
  blockedProcessId: number,
  blockingProcessId: number,
): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const result = await observer.query<{ readonly is_blocked: boolean }>(
      `select $1::integer = any(
         pg_catalog.pg_blocking_pids($2::integer)
       ) as is_blocked`,
      [blockingProcessId, blockedProcessId],
    );
    if (result.rows[0]?.is_blocked === true) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  fail();
}

async function requireFixtureAbsent(
  owner: Client,
  ids: FixtureIds,
): Promise<void> {
  await owner.query("begin transaction read only");
  try {
    const authResult = await owner.query<{ readonly is_present: boolean }>(
      `select exists (
         select 1 from auth.users where id = $1::uuid
       ) as is_present`,
      [ids.authUserId],
    );
    await owner.query("set local role provena_migrator");
    const appResult = await owner.query<{ readonly is_present: boolean }>(
      `select
         exists (select 1 from app.members where id = $1::uuid)
         or exists (select 1 from app.companies where id = $2::uuid)
         or exists (select 1 from app.roles where id = $3::uuid)
         or exists (select 1 from app.role_brains where id = $4::uuid)
         or exists (
           select 1 from app.role_brain_versions
           where role_brain_id = $4::uuid
         )
         or exists (select 1 from app.company_brains where id = $5::uuid)
         or exists (
           select 1 from app.company_brain_versions
           where company_brain_id = $5::uuid
         )
         or exists (select 1 from app.strategies where id = $6::uuid)
         or exists (
           select 1 from app.strategy_versions
           where strategy_id = $6::uuid
         )
         or exists (
           select 1 from app.strategy_approvals
           where strategy_id = $6::uuid
         )
         or exists (select 1 from app.feedback_events where role_id = $3::uuid)
         or exists (
           select 1 from app.idempotency_records
           where scope = any($7::text[])
         )
         or exists (
           select 1 from app.audit_events where member_id = $1::uuid
             or (
               correlation_id = $10::uuid
               and action = 'strategy.generation_completed'
             )
         )
         or exists (
           select 1 from app.job_runs
           where subject_type = 'strategy' and subject_id = $6::uuid
         )
         or exists (
           select 1 from app.outbox_events
           where aggregate_type = 'strategy' and aggregate_id = $6::uuid
         )
         or exists (
           select 1 from app.ai_prompt_versions where id = $8::uuid
         )
         or exists (
           select 1 from app.idempotency_records where scope = $9::text
         ) as is_present`,
      [
        ids.memberId,
        ids.companyId,
        ids.roleId,
        ids.roleBrainId,
        ids.companyBrainId,
        ids.strategyId,
        commandScopes(ids),
        ids.generationPromptId,
        `strategy.generate:${ids.memberId}:${ids.strategyId}`,
        ids.generationCorrelationId,
      ],
    );
    if (
      authResult.rows[0]?.is_present !== false ||
      appResult.rows[0]?.is_present !== false
    ) {
      fail();
    }
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function createFixture(
  owner: Client,
  ids: FixtureIds,
): Promise<StrategyFixture> {
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users (id) values ($1::uuid)", [
      ids.authUserId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members (
         id, auth_user_id, email, display_name, status
       ) values (
         $1::uuid, $2::uuid, $3::extensions.citext,
         'Strategy Concurrency Reviewer', 'active'
       )`,
      [
        ids.memberId,
        ids.authUserId,
        `strategy-concurrency-${ids.memberId}@example.invalid`,
      ],
    );
    await owner.query(
      `insert into app.companies (
         id, name, slug, status, time_zone, created_by_member_id
       ) values (
         $1::uuid, 'Strategy Concurrency Company', $2::extensions.citext,
         'active', 'UTC', $3::uuid
       )`,
      [ids.companyId, `strategy-concurrency-${ids.companyId}`, ids.memberId],
    );
    await owner.query(
      `insert into app.roles (
         id, company_id, title, status, weekly_approval_target, time_zone,
         created_by_member_id, activated_at
       ) values (
         $1::uuid, $2::uuid, 'Strategy Concurrency Engineer', 'active',
         3, 'UTC', $3::uuid, pg_catalog.transaction_timestamp()
       )`,
      [ids.roleId, ids.companyId, ids.memberId],
    );
    await owner.query(
      `insert into app.strategies (id, role_id, company_id)
       values ($1::uuid, $2::uuid, $3::uuid)`,
      [ids.strategyId, ids.roleId, ids.companyId],
    );
    await owner.query(
      `insert into app.role_brains (id, role_id)
       values ($1::uuid, $2::uuid)`,
      [ids.roleBrainId, ids.roleId],
    );
    await owner.query(
      `insert into app.role_brain_versions (
         id, role_brain_id, version_number, source, schema_version,
         content_checksum, section_coverage_json, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 1, 'human_edit', 1,
         pg_catalog.repeat('a', 64),
         '{
           "must_have":"covered",
           "nice_to_have":"not_covered",
           "anti_pattern":"not_covered",
           "target_company":"not_covered",
           "target_background":"not_covered",
           "salary_band":"not_covered",
           "location_rule":"not_covered",
           "seniority":"not_covered",
           "selling_point":"not_covered"
         }'::jsonb,
         $3::uuid
       )`,
      [ids.roleBrainVersionId, ids.roleBrainId, ids.memberId],
    );
    await owner.query(
      `insert into app.role_brain_items (
         id, role_brain_version_id, stable_key, section, display_text,
         structured_value_json, ordinal, origin_kind, created_by_member_id,
         evidence_exemption_reason
       ) values (
         $1::uuid, $2::uuid, 'must_have:engineering', 'must_have',
         $3::text, null, 0, 'human_authored', $4::uuid,
         'Synthetic local concurrency fact.'
       )`,
      [ids.roleBrainItemId, ids.roleBrainVersionId, sourceText, ids.memberId],
    );
    await owner.query(
      `insert into app.role_brain_approvals (
         id, role_brain_version_id, approved_by_member_id, approved_at
       ) values (
         $1::uuid, $2::uuid, $3::uuid,
         pg_catalog.transaction_timestamp()
       )`,
      [ids.roleBrainApprovalId, ids.roleBrainVersionId, ids.memberId],
    );
    await owner.query(
      `update app.role_brains
       set current_version_id = $2::uuid,
         latest_approved_version_id = $2::uuid,
         lock_version = 1,
         updated_at = pg_catalog.transaction_timestamp()
       where id = $1::uuid`,
      [ids.roleBrainId, ids.roleBrainVersionId],
    );
    await owner.query(
      `insert into app.company_brains (id, company_id)
       values ($1::uuid, $2::uuid)`,
      [ids.companyBrainId, ids.companyId],
    );
    await owner.query(
      `insert into app.company_brain_versions (
         id, company_brain_id, version_number, source, schema_version,
         content_checksum, section_coverage_json, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 1, 'human_edit', 2,
         pg_catalog.repeat('b', 64), $3::jsonb, $4::uuid
       )`,
      [
        ids.companyBrainVersionId,
        ids.companyBrainId,
        JSON.stringify(companyBrainManifest),
        ids.memberId,
      ],
    );
    await owner.query(
      `update app.company_brains
       set current_version_id = $2::uuid,
         lock_version = 1,
         updated_at = pg_catalog.transaction_timestamp()
       where id = $1::uuid`,
      [ids.companyBrainId, ids.companyBrainVersionId],
    );

    await owner.query(
      `insert into app.ai_prompt_versions (
         id, capability, version_number, provider, model_default,
         prompt_template, output_schema_json, schema_hash, activated_at
       ) values (
         $1::uuid, 'strategy_generation', 900000001, 'testkit',
         'strategy-generator-fake',
         'Synthetic local-only Strategy prompt.',
         '{"additionalProperties":false,"properties":{"schemaVersion":{"const":1}},"required":["schemaVersion"],"type":"object"}'::jsonb,
         'becd8db71aa9cecebeb388ec285cd8f8e3ff3758a9bfc5d027d29e8720d3dc9d',
         pg_catalog.transaction_timestamp()
       )`,
      [ids.generationPromptId],
    );

    const checksumResult = await owner.query<{
      readonly content_checksum: string;
      readonly grounding_checksum: string;
      readonly source_checksum: string;
    }>(
      `select
         private.strategy_content_checksum(
           $1::jsonb, $2::jsonb
         ) as content_checksum,
         private.strategy_grounding_checksum(
           pg_catalog.jsonb_build_object(
             'schemaVersion', 1,
             'entries', pg_catalog.jsonb_build_array(
               pg_catalog.jsonb_build_object(
                 'block', 'filters',
                 'itemKey', 'title',
                 'sources', pg_catalog.jsonb_build_array(
                   pg_catalog.jsonb_build_object(
                     'sourceKind', 'role_brain_item',
                     'sourceKey', 'role_source_001',
                     'contentChecksum', private.strategy_sha256($3::text)
                   )
                 )
               ),
               pg_catalog.jsonb_build_object(
                 'block', 'criteria',
                 'itemKey', 'engineering_fit',
                 'sources', pg_catalog.jsonb_build_array(
                   pg_catalog.jsonb_build_object(
                     'sourceKind', 'role_brain_item',
                     'sourceKey', 'role_source_001',
                     'contentChecksum', private.strategy_sha256($3::text)
                   )
                 )
               )
             )
           )
         ) as grounding_checksum,
         private.strategy_sha256($3::text) as source_checksum`,
      [JSON.stringify(baseFilters), JSON.stringify(criteria), sourceText],
    );
    const checksums = checksumResult.rows[0];
    if (checksums === undefined) fail();

    const requestResult = await owner.query<{
      readonly correlation_id: string | null;
      readonly job_id: string | null;
      readonly outbox_event_id: string | null;
      readonly outcome: string;
    }>(
      `select command_result.outcome,
         command_result.job_id::text,
         command_result.outbox_event_id::text,
         command_result.correlation_id::text
       from private.request_strategy_generation(
         $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid,
         null::uuid, 0, $6::uuid, $7::uuid
       ) command_result`,
      [
        ids.memberId,
        ids.authUserId,
        ids.roleId,
        ids.roleBrainVersionId,
        ids.companyBrainVersionId,
        ids.generationRequestIdempotencyKey,
        ids.generationCorrelationId,
      ],
    );
    const request = requestResult.rows[0];
    if (
      request?.outcome !== "created" ||
      request.job_id === null ||
      request.outbox_event_id === null ||
      request.correlation_id !== ids.generationCorrelationId
    ) {
      fail();
    }

    const publicationResult = await owner.query<{ readonly id: string }>(
      `update app.outbox_events
       set status = 'succeeded',
         published_at = pg_catalog.transaction_timestamp(),
         last_attempt_at = pg_catalog.transaction_timestamp()
       where id = $1::uuid and status = 'pending'
       returning id::text`,
      [request.outbox_event_id],
    );
    if (publicationResult.rows[0]?.id !== request.outbox_event_id) fail();

    const workflowRunId = `strategy-review-concurrency:${request.job_id}`;
    const registrationResult = await owner.query<{ readonly outcome: string }>(
      `select registration.outcome
       from private.register_strategy_workflow_run(
         $1::uuid, $2::uuid, $3::text, $4::uuid
       ) registration`,
      [
        request.job_id,
        request.outbox_event_id,
        workflowRunId,
        ids.generationCorrelationId,
      ],
    );
    if (registrationResult.rows[0]?.outcome !== "registered") fail();

    const claimResult = await owner.query<{
      readonly ai_run_id: string | null;
      readonly outcome: string;
    }>(
      `select claim.outcome, claim.ai_run_id::text
       from private.claim_strategy_generation(
         $1::uuid, $2::uuid, $3::text, $4::uuid, $5::uuid, 120
       ) claim`,
      [
        request.job_id,
        request.outbox_event_id,
        workflowRunId,
        ids.generationCorrelationId,
        ids.generationExecutionClaimToken,
      ],
    );
    const claim = claimResult.rows[0];
    if (claim?.outcome !== "claimed" || claim.ai_run_id === null) fail();

    const generatedOutput = {
      schemaVersion: 1,
      content: { filters: baseFilters, criteria },
      grounding: {
        schemaVersion: 1,
        entries: [
          {
            block: "filters",
            itemKey: "title",
            sources: [
              {
                sourceKind: "role_brain_item",
                sourceKey: "role_source_001",
                contentChecksum: checksums.source_checksum,
              },
            ],
          },
          {
            block: "criteria",
            itemKey: "engineering_fit",
            sources: [
              {
                sourceKind: "role_brain_item",
                sourceKey: "role_source_001",
                contentChecksum: checksums.source_checksum,
              },
            ],
          },
        ],
      },
    };
    const completionResult = await owner.query<{
      readonly outcome: string;
      readonly version_id: string | null;
    }>(
      `select completed.outcome, completed.version_id::text
       from private.complete_strategy_generation(
         $1::uuid, $2::uuid, $3::uuid, $4::jsonb, $5::text, $6::text,
         10, 20, 'reported', 'local-strategy-concurrency-response'
       ) completed`,
      [
        request.job_id,
        claim.ai_run_id,
        ids.generationExecutionClaimToken,
        JSON.stringify(generatedOutput),
        checksums.content_checksum,
        checksums.grounding_checksum,
      ],
    );
    const completion = completionResult.rows[0];
    if (completion?.outcome !== "created" || completion.version_id === null) {
      fail();
    }

    await owner.query("set constraints all immediate");
    await owner.query("commit");
    return {
      contentChecksum: checksums.content_checksum,
      ids: { ...ids, strategyVersionId: completion.version_id },
    };
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function removeFixture(owner: Client, ids: FixtureIds): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `delete from app.idempotency_records
       where scope = any($1::text[]) or scope = $2::text`,
      [
        commandScopes(ids),
        `strategy.generate:${ids.memberId}:${ids.strategyId}`,
      ],
    );
    await owner.query(
      `delete from app.audit_events
       where member_id = $1::uuid
         or (
           correlation_id = $2::uuid
           and action = 'strategy.generation_completed'
         )`,
      [ids.memberId, ids.generationCorrelationId],
    );
    await owner.query(
      "delete from app.feedback_events where role_id = $1::uuid",
      [ids.roleId],
    );
    await owner.query(
      "delete from app.strategy_approvals where strategy_id = $1::uuid",
      [ids.strategyId],
    );
    await owner.query(
      `delete from app.strategy_content_sources
       where strategy_version_id in (
         select id from app.strategy_versions where strategy_id = $1::uuid
       )`,
      [ids.strategyId],
    );
    await owner.query(
      `delete from app.strategy_criteria
       where strategy_version_id in (
         select id from app.strategy_versions where strategy_id = $1::uuid
       )`,
      [ids.strategyId],
    );
    await owner.query(
      "delete from app.strategy_versions where strategy_id = $1::uuid",
      [ids.strategyId],
    );
    await owner.query(
      `delete from app.ai_run_sources
       where ai_run_id in (
         select run_row.id from app.ai_runs run_row
         join app.job_runs job_row on job_row.id = run_row.job_run_id
         where job_row.subject_type = 'strategy'
           and job_row.subject_id = $1::uuid
       )`,
      [ids.strategyId],
    );
    await owner.query(
      `delete from app.ai_runs
       where job_run_id in (
         select id from app.job_runs
         where subject_type = 'strategy' and subject_id = $1::uuid
       )`,
      [ids.strategyId],
    );
    await owner.query(
      "delete from app.strategy_generation_jobs where strategy_id = $1::uuid",
      [ids.strategyId],
    );
    await owner.query(
      `delete from app.job_runs
       where subject_type = 'strategy' and subject_id = $1::uuid`,
      [ids.strategyId],
    );
    await owner.query(
      `delete from app.outbox_events
       where aggregate_type = 'strategy' and aggregate_id = $1::uuid`,
      [ids.strategyId],
    );
    await owner.query(
      `delete from app.strategy_ai_submission_buckets
       where member_id = $1::uuid and role_id = $2::uuid`,
      [ids.memberId, ids.roleId],
    );
    await owner.query(
      "delete from app.ai_prompt_versions where id = $1::uuid",
      [ids.generationPromptId],
    );
    await owner.query("delete from app.strategies where id = $1::uuid", [
      ids.strategyId,
    ]);
    await owner.query(
      `delete from app.role_brain_approvals
       where role_brain_version_id in (
         select id from app.role_brain_versions where role_brain_id = $1::uuid
       )`,
      [ids.roleBrainId],
    );
    await owner.query(
      `delete from app.role_brain_item_evidence
       where role_brain_item_id in (
         select item.id
         from app.role_brain_items item
         join app.role_brain_versions version_row
           on version_row.id = item.role_brain_version_id
         where version_row.role_brain_id = $1::uuid
       )`,
      [ids.roleBrainId],
    );
    await owner.query(
      `delete from app.role_brain_items
       where role_brain_version_id in (
         select id from app.role_brain_versions where role_brain_id = $1::uuid
       )`,
      [ids.roleBrainId],
    );
    await owner.query(
      "delete from app.role_brain_versions where role_brain_id = $1::uuid",
      [ids.roleBrainId],
    );
    await owner.query("delete from app.role_brains where id = $1::uuid", [
      ids.roleBrainId,
    ]);
    await owner.query(
      `delete from app.company_brain_sources
       where company_brain_version_id in (
         select id from app.company_brain_versions
         where company_brain_id = $1::uuid
       )`,
      [ids.companyBrainId],
    );
    await owner.query(
      `delete from app.company_brain_items
       where company_brain_version_id in (
         select id from app.company_brain_versions
         where company_brain_id = $1::uuid
       )`,
      [ids.companyBrainId],
    );
    await owner.query(
      "delete from app.company_brain_versions where company_brain_id = $1::uuid",
      [ids.companyBrainId],
    );
    await owner.query("delete from app.company_brains where id = $1::uuid", [
      ids.companyBrainId,
    ]);
    await owner.query("delete from app.roles where id = $1::uuid", [
      ids.roleId,
    ]);
    await owner.query("delete from app.companies where id = $1::uuid", [
      ids.companyId,
    ]);
    await owner.query("delete from app.members where id = $1::uuid", [
      ids.memberId,
    ]);
    await owner.query("reset role");
    await owner.query("set local session_replication_role = origin");
    await owner.query("delete from auth.users where id = $1::uuid", [
      ids.authUserId,
    ]);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function editStrategy(
  client: Client,
  fixture: StrategyFixture,
  expectedLockVersion: bigint,
  idempotencyKey: string,
  correlationId: string,
): Promise<EditStrategyRow> {
  const result = await client.query<EditStrategyRow>(
    `select
       command_result.outcome,
       command_result.strategy_id::text,
       command_result.strategy_version_id::text,
       command_result.strategy_version_number::text,
       command_result.feedback_event_id::text,
       command_result.content_checksum,
       command_result.grounding_checksum,
       command_result.strategy_root_lock_version::text,
       command_result.replayed
     from private.edit_strategy(
       $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text, $6::bigint,
       'filters', $7::jsonb, null::jsonb, $8::text, $9::uuid, $10::uuid
     ) command_result`,
    [
      fixture.ids.memberId,
      fixture.ids.authUserId,
      fixture.ids.roleId,
      fixture.ids.strategyVersionId,
      fixture.contentChecksum,
      expectedLockVersion.toString(),
      JSON.stringify(editedFilters),
      editReason,
      idempotencyKey,
      correlationId,
    ],
  );
  if (result.rows.length !== 1 || result.rows[0] === undefined) fail();
  return result.rows[0];
}

async function approveStrategy(
  client: Client,
  fixture: StrategyFixture,
  expectedLockVersion: bigint,
  idempotencyKey: string,
  correlationId: string,
): Promise<ApproveStrategyRow> {
  const result = await client.query<ApproveStrategyRow>(
    `select
       command_result.outcome,
       command_result.strategy_id::text,
       command_result.approval_id::text,
       command_result.strategy_version_id::text,
       command_result.strategy_version_number::text,
       command_result.strategy_root_lock_version::text,
       command_result.approved_at::text,
       command_result.replayed
     from private.approve_strategy(
       $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text, $6::bigint,
       $7::uuid, $8::uuid
     ) command_result`,
    [
      fixture.ids.memberId,
      fixture.ids.authUserId,
      fixture.ids.roleId,
      fixture.ids.strategyVersionId,
      fixture.contentChecksum,
      expectedLockVersion.toString(),
      idempotencyKey,
      correlationId,
    ],
  );
  if (result.rows.length !== 1 || result.rows[0] === undefined) fail();
  return result.rows[0];
}

async function readPersistedState(
  owner: Client,
  ids: FixtureIds,
): Promise<PersistedState> {
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const root = await owner.query<RootRow>(
      `select current_version_id::text, latest_approved_version_id::text,
         lock_version::text
       from app.strategies where id = $1::uuid`,
      [ids.strategyId],
    );
    const versions = await owner.query<VersionRow>(
      `select version_row.id::text, version_row.version_number::text,
         version_row.parent_version_id::text, version_row.creation_channel,
         version_row.change_reason as reason_text,
         version_row.content_checksum, version_row.grounding_checksum,
         (select pg_catalog.count(*)::text from app.strategy_criteria criterion
           where criterion.strategy_version_id = version_row.id
         ) as criteria_count,
         (select pg_catalog.count(*)::text from app.strategy_content_sources source
           where source.strategy_version_id = version_row.id
         ) as source_count,
         (select pg_catalog.count(*)::text from app.feedback_events feedback
           where feedback.strategy_version_id = version_row.id
             and feedback.strategy_edit_schema_version = 1
         ) as feedback_count
       from app.strategy_versions version_row
       where version_row.strategy_id = $1::uuid
       order by version_row.version_number`,
      [ids.strategyId],
    );
    const approvals = await owner.query<ApprovalRow>(
      `select id::text, strategy_version_id::text,
         approved_by_member_id::text, strategy_content_checksum
       from app.strategy_approvals
       where strategy_id = $1::uuid
       order by approved_at, id`,
      [ids.strategyId],
    );
    const feedback = await owner.query<FeedbackRow>(
      `select id::text, strategy_version_id::text, reason_text,
         actor_member_id::text, source_type, source_id::text,
         strategy_edit_schema_version::text,
         structured_feedback_json ->> 'baseStrategyVersionId'
           as base_strategy_version_id,
         structured_feedback_json ->> 'changeKind' as change_kind
       from app.feedback_events
       where role_id = $1::uuid and strategy_edit_schema_version = 1
       order by occurred_at, id`,
      [ids.roleId],
    );
    const idempotency = await owner.query<IdempotencyRow>(
      `select scope, idempotency_key, status, resource_type,
         resource_id::text, response_json ->> 'outcome' as response_outcome,
         response_json ->> 'strategyRootLockVersion'
           as response_lock_version
       from app.idempotency_records
       where scope = any($1::text[])
       order by scope, idempotency_key`,
      [commandScopes(ids)],
    );
    const audits = await owner.query<AuditRow>(
      `select action, resource_id::text, request_id::text,
         correlation_id::text
       from app.audit_events
       where member_id = $1::uuid
         and action in ('strategy.approved', 'strategy.edited')
       order by occurred_at, id`,
      [ids.memberId],
    );
    if (root.rows.length !== 1 || root.rows[0] === undefined) fail();
    await owner.query("commit");
    return {
      approvals: approvals.rows,
      audits: audits.rows,
      feedback: feedback.rows,
      idempotency: idempotency.rows,
      root: root.rows[0],
      versions: versions.rows,
    };
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

function requireContentlessEdit(row: EditStrategyRow, outcome: string): void {
  if (
    row.outcome !== outcome ||
    row.strategy_id !== null ||
    row.strategy_version_id !== null ||
    row.strategy_version_number !== null ||
    row.feedback_event_id !== null ||
    row.content_checksum !== null ||
    row.grounding_checksum !== null ||
    row.strategy_root_lock_version !== null ||
    row.replayed
  ) {
    fail();
  }
}

function requireContentlessApproval(
  row: ApproveStrategyRow,
  outcome: string,
): void {
  if (
    row.outcome !== outcome ||
    row.strategy_id !== null ||
    row.approval_id !== null ||
    row.strategy_version_id !== null ||
    row.strategy_version_number !== null ||
    row.strategy_root_lock_version !== null ||
    row.approved_at !== null ||
    row.replayed
  ) {
    fail();
  }
}

function requireApprovalWinner(
  row: ApproveStrategyRow,
  fixture: StrategyFixture,
): string {
  if (
    row.outcome !== "created" ||
    row.strategy_id !== fixture.ids.strategyId ||
    row.approval_id === null ||
    row.strategy_version_id !== fixture.ids.strategyVersionId ||
    row.strategy_version_number !== "1" ||
    row.strategy_root_lock_version !== "2" ||
    row.approved_at === null ||
    row.replayed
  ) {
    fail();
  }
  return row.approval_id;
}

function requireStateAfterApproval(
  state: PersistedState,
  fixture: StrategyFixture,
  approvalId: string,
): void {
  const approval = state.approvals[0];
  const idempotency = state.idempotency[0];
  const audit = state.audits[0];
  if (
    state.root.current_version_id !== fixture.ids.strategyVersionId ||
    state.root.latest_approved_version_id !== fixture.ids.strategyVersionId ||
    state.root.lock_version !== "2" ||
    state.versions.length !== 1 ||
    state.versions[0]?.id !== fixture.ids.strategyVersionId ||
    state.versions[0].criteria_count !== "1" ||
    state.versions[0].source_count !== "2" ||
    state.versions[0].feedback_count !== "0" ||
    state.approvals.length !== 1 ||
    approval?.id !== approvalId ||
    approval.strategy_version_id !== fixture.ids.strategyVersionId ||
    approval.approved_by_member_id !== fixture.ids.memberId ||
    approval.strategy_content_checksum !== fixture.contentChecksum ||
    state.feedback.length !== 0 ||
    state.idempotency.length !== 1 ||
    idempotency?.scope !== commandScopes(fixture.ids)[0] ||
    idempotency?.idempotency_key !== fixture.ids.approvalWinnerIdempotencyKey ||
    idempotency?.status !== "completed" ||
    idempotency?.resource_type !== "strategy_approval" ||
    idempotency?.resource_id !== approvalId ||
    idempotency?.response_outcome !== "created" ||
    idempotency?.response_lock_version !== "2" ||
    state.audits.length !== 1 ||
    audit?.action !== "strategy.approved" ||
    audit.resource_id !== approvalId ||
    audit.request_id !== fixture.ids.approvalWinnerIdempotencyKey ||
    audit.correlation_id !== fixture.ids.approvalWinnerCorrelationId
  ) {
    fail();
  }
}

function requireApprovalReplay(
  row: ApproveStrategyRow,
  fixture: StrategyFixture,
  approvalId: string,
): void {
  if (
    row.outcome !== "replayed" ||
    row.strategy_id !== fixture.ids.strategyId ||
    row.approval_id !== approvalId ||
    row.strategy_version_id !== fixture.ids.strategyVersionId ||
    row.strategy_version_number !== "1" ||
    row.strategy_root_lock_version !== "2" ||
    row.approved_at === null ||
    !row.replayed
  ) {
    fail();
  }
}

function requireEditWinner(
  row: EditStrategyRow,
  fixture: StrategyFixture,
): void {
  if (
    row.outcome !== "created" ||
    row.strategy_id !== fixture.ids.strategyId ||
    row.strategy_version_id === null ||
    row.strategy_version_id === fixture.ids.strategyVersionId ||
    row.strategy_version_number !== "2" ||
    row.feedback_event_id === null ||
    row.content_checksum === null ||
    row.content_checksum === fixture.contentChecksum ||
    row.grounding_checksum === null ||
    row.strategy_root_lock_version !== "3" ||
    row.replayed
  ) {
    fail();
  }
}

function requireFinalState(
  state: PersistedState,
  fixture: StrategyFixture,
  approvalId: string,
  edit: EditStrategyRow,
): void {
  const editedVersion = state.versions[1];
  const feedback = state.feedback[0];
  const expectedScopes = commandScopes(fixture.ids);
  const approvalRecord = state.idempotency.find(
    ({ idempotency_key }) =>
      idempotency_key === fixture.ids.approvalWinnerIdempotencyKey,
  );
  const editRecord = state.idempotency.find(
    ({ idempotency_key }) =>
      idempotency_key === fixture.ids.editWinnerIdempotencyKey,
  );
  const approvalAudit = state.audits.find(
    ({ action }) => action === "strategy.approved",
  );
  const editAudit = state.audits.find(
    ({ action }) => action === "strategy.edited",
  );
  if (
    edit.strategy_version_id === null ||
    edit.feedback_event_id === null ||
    edit.content_checksum === null ||
    edit.grounding_checksum === null ||
    state.root.current_version_id !== edit.strategy_version_id ||
    state.root.latest_approved_version_id !== fixture.ids.strategyVersionId ||
    state.root.lock_version !== "3" ||
    state.versions.length !== 2 ||
    state.versions[0]?.id !== fixture.ids.strategyVersionId ||
    editedVersion?.id !== edit.strategy_version_id ||
    editedVersion.version_number !== "2" ||
    editedVersion.parent_version_id !== fixture.ids.strategyVersionId ||
    editedVersion.creation_channel !== "direct_edit" ||
    editedVersion.reason_text !== editReason ||
    editedVersion.content_checksum !== edit.content_checksum ||
    editedVersion.grounding_checksum !== edit.grounding_checksum ||
    editedVersion.criteria_count !== "1" ||
    editedVersion.source_count !== "2" ||
    editedVersion.feedback_count !== "1" ||
    state.approvals.length !== 1 ||
    state.approvals[0]?.id !== approvalId ||
    state.approvals[0].strategy_version_id !== fixture.ids.strategyVersionId ||
    state.feedback.length !== 1 ||
    feedback?.id !== edit.feedback_event_id ||
    feedback.strategy_version_id !== edit.strategy_version_id ||
    feedback.actor_member_id !== fixture.ids.memberId ||
    feedback.reason_text !== editReason ||
    feedback.source_type !== "strategy_direct_edit" ||
    feedback.source_id !== edit.strategy_version_id ||
    feedback.strategy_edit_schema_version !== "1" ||
    feedback.base_strategy_version_id !== fixture.ids.strategyVersionId ||
    feedback.change_kind !== "filters" ||
    state.idempotency.length !== 2 ||
    approvalRecord?.scope !== expectedScopes[0] ||
    approvalRecord?.status !== "completed" ||
    approvalRecord?.resource_type !== "strategy_approval" ||
    approvalRecord?.resource_id !== approvalId ||
    approvalRecord?.response_outcome !== "created" ||
    approvalRecord?.response_lock_version !== "2" ||
    editRecord?.scope !== expectedScopes[1] ||
    editRecord?.status !== "completed" ||
    editRecord?.resource_type !== "strategy_version" ||
    editRecord?.resource_id !== edit.strategy_version_id ||
    editRecord?.response_outcome !== "created" ||
    editRecord?.response_lock_version !== "3" ||
    state.idempotency.some(
      ({ idempotency_key, status }) =>
        status === "processing" ||
        idempotency_key === fixture.ids.editLoserIdempotencyKey ||
        idempotency_key === fixture.ids.approvalLoserIdempotencyKey,
    ) ||
    state.audits.length !== 2 ||
    approvalAudit?.resource_id !== approvalId ||
    approvalAudit.request_id !== fixture.ids.approvalWinnerIdempotencyKey ||
    approvalAudit.correlation_id !== fixture.ids.approvalWinnerCorrelationId ||
    editAudit?.resource_id !== edit.strategy_version_id ||
    editAudit.request_id !== fixture.ids.editWinnerIdempotencyKey ||
    editAudit.correlation_id !== fixture.ids.editWinnerCorrelationId
  ) {
    fail();
  }
}

function requireEditReplay(
  replay: EditStrategyRow,
  created: EditStrategyRow,
  fixture: StrategyFixture,
): void {
  if (
    replay.outcome !== "replayed" ||
    replay.strategy_id !== fixture.ids.strategyId ||
    replay.strategy_version_id !== created.strategy_version_id ||
    replay.strategy_version_number !== "2" ||
    replay.feedback_event_id !== created.feedback_event_id ||
    replay.content_checksum !== created.content_checksum ||
    replay.grounding_checksum !== created.grounding_checksum ||
    replay.strategy_root_lock_version !== "3" ||
    !replay.replayed
  ) {
    fail();
  }
}

export async function verifyLocalStrategyReviewConcurrency(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) fail();

  const owner = new Client({
    application_name: "provena_strategy_review_concurrency_observer",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  const firstRuntime = runtimeClient(
    "provena_strategy_review_concurrency_runtime_a",
  );
  const secondRuntime = runtimeClient(
    "provena_strategy_review_concurrency_runtime_b",
  );
  const ids = fixtureIds();
  let ownerConnected = false;
  let firstRuntimeConnected = false;
  let secondRuntimeConnected = false;
  let firstRuntimeTransactionOpen = false;
  let secondRuntimeTransactionOpen = false;
  let pendingCommand:
    Promise<ApproveStrategyRow> | Promise<EditStrategyRow> | undefined;
  let fixtureOwned = false;
  let failed = false;

  try {
    await requireReadyTopology(prepared.session.runtime);
    await owner.connect();
    ownerConnected = true;
    await firstRuntime.connect();
    firstRuntimeConnected = true;
    await secondRuntime.connect();
    secondRuntimeConnected = true;
    await requireFixtureAbsent(owner, ids);
    fixtureOwned = true;
    const fixture = await createFixture(owner, ids);

    const firstProcess = await firstRuntime.query<{
      readonly process_id: number;
    }>("select pg_catalog.pg_backend_pid() as process_id");
    const secondProcess = await secondRuntime.query<{
      readonly process_id: number;
    }>("select pg_catalog.pg_backend_pid() as process_id");
    const firstProcessId = firstProcess.rows[0]?.process_id;
    const secondProcessId = secondProcess.rows[0]?.process_id;
    if (firstProcessId === undefined || secondProcessId === undefined) fail();

    await firstRuntime.query("begin");
    firstRuntimeTransactionOpen = true;
    const approvalWinner = await approveStrategy(
      firstRuntime,
      fixture,
      1n,
      ids.approvalWinnerIdempotencyKey,
      ids.approvalWinnerCorrelationId,
    );
    const approvalId = requireApprovalWinner(approvalWinner, fixture);
    pendingCommand = editStrategy(
      secondRuntime,
      fixture,
      1n,
      ids.editLoserIdempotencyKey,
      ids.editLoserCorrelationId,
    );
    await requireBlockedBy(owner, secondProcessId, firstProcessId);
    await firstRuntime.query("commit");
    firstRuntimeTransactionOpen = false;
    const editLoser = await pendingCommand;
    pendingCommand = undefined;
    if (!("feedback_event_id" in editLoser)) fail();
    requireContentlessEdit(editLoser, "stale");

    requireStateAfterApproval(
      await readPersistedState(owner, ids),
      fixture,
      approvalId,
    );
    requireApprovalReplay(
      await approveStrategy(
        firstRuntime,
        fixture,
        1n,
        ids.approvalWinnerIdempotencyKey,
        ids.approvalWinnerCorrelationId,
      ),
      fixture,
      approvalId,
    );

    await secondRuntime.query("begin");
    secondRuntimeTransactionOpen = true;
    const editWinner = await editStrategy(
      secondRuntime,
      fixture,
      2n,
      ids.editWinnerIdempotencyKey,
      ids.editWinnerCorrelationId,
    );
    requireEditWinner(editWinner, fixture);
    pendingCommand = approveStrategy(
      firstRuntime,
      fixture,
      2n,
      ids.approvalLoserIdempotencyKey,
      ids.approvalLoserCorrelationId,
    );
    await requireBlockedBy(owner, firstProcessId, secondProcessId);
    await secondRuntime.query("commit");
    secondRuntimeTransactionOpen = false;
    const approvalLoser = await pendingCommand;
    pendingCommand = undefined;
    if (!("approval_id" in approvalLoser)) fail();
    requireContentlessApproval(approvalLoser, "stale");

    requireEditReplay(
      await editStrategy(
        secondRuntime,
        fixture,
        2n,
        ids.editWinnerIdempotencyKey,
        ids.editWinnerCorrelationId,
      ),
      editWinner,
      fixture,
    );
    requireFinalState(
      await readPersistedState(owner, ids),
      fixture,
      approvalId,
      editWinner,
    );
    await requireReadyTopology(prepared.session.runtime);
  } catch {
    failed = true;
  } finally {
    if (firstRuntimeConnected && firstRuntimeTransactionOpen) {
      await firstRuntime.query("rollback").catch(() => (failed = true));
      firstRuntimeTransactionOpen = false;
    }
    if (secondRuntimeConnected && secondRuntimeTransactionOpen) {
      await secondRuntime.query("rollback").catch(() => (failed = true));
      secondRuntimeTransactionOpen = false;
    }
    if (pendingCommand !== undefined) {
      await pendingCommand.catch(() => undefined);
      pendingCommand = undefined;
    }
    if (ownerConnected && fixtureOwned) {
      try {
        await removeFixture(owner, ids);
        await requireFixtureAbsent(owner, ids);
      } catch (caught) {
        // Reported rather than thrown: this runs while the scenario's own error
        // may be travelling, and a throw here would replace it outright.
        console.error(
          `Strategy review cleanup failed: ${describeCaughtDiagnostic(caught)}.`,
        );
        failed = true;
      }
    }
    await Promise.all([
      ownerConnected ? owner.end().catch(() => (failed = true)) : undefined,
      firstRuntimeConnected
        ? firstRuntime.end().catch(() => (failed = true))
        : undefined,
      secondRuntimeConnected
        ? secondRuntime.end().catch(() => (failed = true))
        : undefined,
    ]);
    if (!prepared.session.dispose()) failed = true;
  }

  if (failed) fail();
}

export async function runLocalStrategyReviewConcurrencyCli(
  arguments_: readonly string[],
): Promise<number> {
  if (arguments_.length !== 0) {
    console.error("Usage: pnpm test:strategy-review-foundation");
    return 2;
  }
  try {
    await verifyLocalStrategyReviewConcurrency();
    console.log("Local Strategy review concurrency verification passed.");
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
  void runLocalStrategyReviewConcurrencyCli(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
  );
}
