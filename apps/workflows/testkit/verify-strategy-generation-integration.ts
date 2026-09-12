import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import type { OutboxEventPublisherPort } from "@provena/application";
import {
  approveStrategy,
  confirmStrategyChangeProposal,
  editRoleBrain,
  editStrategy,
  loadApprovedStrategyForSourcing,
  loadRoleBrainApproval,
  loadStrategyConversation,
  loadStrategyWorkspace,
  requestStrategyGeneration,
  submitStrategyAgentMessage,
} from "@provena/application";
import {
  strategyAgentRequestedEnvelopeSchema,
  strategyGenerationRequestedEnvelopeSchema,
  type StrategyCriteriaV1,
} from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { roleBrainSections } from "@provena/domain";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../../../scripts/database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../../../scripts/database/local-supabase-topology.js";
import {
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
} from "../../../scripts/local/environment.js";
import { syntheticPromptVersionNumber } from "../../../scripts/local/synthetic-prompt-versions.js";
import {
  reportWorkflowRuntimeChildFailure,
  type WorkflowRuntimeChildStage,
} from "../../../scripts/local/workflow-runtime-diagnostics.js";
import { requireNoActiveLocalMembers } from "../../../scripts/members/local-members.js";
import { createStrategyTestHarness } from "./strategy-harness.js";

const integrationFailureMessage =
  "The local Strategy workflow integration check failed.";

interface StrategyFixture {
  readonly agentConfirmationCorrelationId: string;
  readonly agentConfirmationIdempotencyKey: string;
  readonly agentCorrelationId: string;
  readonly agentIdempotencyKey: string;
  readonly agentPromptId: string;
  readonly agentPromptVersionNumber: number;
  readonly approvalCorrelationId: string;
  readonly authUserId: string;
  readonly companyBrainId: string;
  readonly companyBrainItemId: string;
  readonly companyBrainVersionId: string;
  readonly companyId: string;
  readonly correlationId: string;
  readonly directEditCorrelationId: string;
  readonly directEditIdempotencyKey: string;
  readonly idempotencyKey: string;
  readonly memberId: string;
  readonly promptId: string;
  readonly promptVersionNumber: number;
  readonly roleBrainAntiPatternItemId: string;
  readonly roleBrainEditCorrelationId: string;
  readonly roleBrainEditIdempotencyKey: string;
  readonly roleBrainId: string;
  readonly roleBrainMustHaveItemId: string;
  readonly roleBrainVersionId: string;
  readonly roleId: string;
  readonly strategyId: string;
  readonly strategyApprovalCorrelationId: string;
  readonly strategyApprovalIdempotencyKey: string;
}

interface PersistedStrategyState {
  readonly feedback_count: number;
  readonly job_status: string;
  readonly outbox_status: string;
  readonly result_version_id: string | null;
  readonly strategy_approval_count: number;
  readonly strategy_feedback_review_count: number;
  readonly strategy_latest_approved_version_id: string | null;
  readonly strategy_version_count: number;
  readonly strategy_version_schema: number | null;
}

function fail(): never {
  throw new Error(integrationFailureMessage);
}

function requireNotAborted(signal: AbortSignal): void {
  if (signal.aborted) fail();
}

function createFixture(): StrategyFixture {
  const promptId = randomUUID();
  const agentPromptId = randomUUID();
  return Object.freeze({
    agentConfirmationCorrelationId: randomUUID(),
    agentConfirmationIdempotencyKey: randomUUID(),
    agentCorrelationId: randomUUID(),
    agentIdempotencyKey: randomUUID(),
    agentPromptId,
    agentPromptVersionNumber: syntheticPromptVersionNumber(agentPromptId),
    approvalCorrelationId: randomUUID(),
    authUserId: randomUUID(),
    companyBrainId: randomUUID(),
    companyBrainItemId: randomUUID(),
    companyBrainVersionId: randomUUID(),
    companyId: randomUUID(),
    correlationId: randomUUID(),
    directEditCorrelationId: randomUUID(),
    directEditIdempotencyKey: randomUUID(),
    idempotencyKey: randomUUID(),
    memberId: randomUUID(),
    promptId,
    promptVersionNumber: syntheticPromptVersionNumber(promptId),
    roleBrainAntiPatternItemId: randomUUID(),
    roleBrainEditCorrelationId: randomUUID(),
    roleBrainEditIdempotencyKey: randomUUID(),
    roleBrainId: randomUUID(),
    roleBrainMustHaveItemId: randomUUID(),
    roleBrainVersionId: randomUUID(),
    roleId: randomUUID(),
    strategyId: randomUUID(),
    strategyApprovalCorrelationId: randomUUID(),
    strategyApprovalIdempotencyKey: randomUUID(),
  });
}

const roleCoverage = Object.freeze({
  anti_pattern: "covered",
  location_rule: "not_covered",
  must_have: "covered",
  nice_to_have: "not_covered",
  salary_band: "not_covered",
  selling_point: "not_covered",
  seniority: "not_covered",
  target_background: "not_covered",
  target_company: "not_covered",
});

function companySection(coverage: "supported" | "unknown") {
  return Object.freeze({
    coverage,
    human_edit_reason: "Synthetic local integration fixture.",
    provenance: "cpl_edited",
    researched_at: null,
  });
}

const companyCoverage = Object.freeze({
  competitor: companySection("unknown"),
  selling_point: companySection("unknown"),
  stage_and_funding: companySection("unknown"),
  talent_source: companySection("supported"),
  what_they_do: companySection("unknown"),
});

const fakePromptOutputSchema = Object.freeze({
  additionalProperties: false,
  properties: Object.freeze({ schemaVersion: Object.freeze({ const: 1 }) }),
  required: Object.freeze(["schemaVersion"]),
  type: "object",
});

async function requireReadyTopology(
  runtime: Parameters<typeof verifyLocalSupabaseTopology>[0],
): Promise<void> {
  const topology = await verifyLocalSupabaseTopology(runtime);
  if (!("state" in topology) || topology.state !== "ready") fail();
}

async function insertFixture(
  owner: Client,
  fixture: StrategyFixture,
): Promise<void> {
  const fixtureSuffix = fixture.companyId.replaceAll("-", "");
  const promptSchemaHash = createHash("sha256")
    .update(JSON.stringify(fakePromptOutputSchema))
    .digest("hex");

  await owner.query("begin");
  try {
    await owner.query(`insert into auth.users (id) values ($1::uuid)`, [
      fixture.authUserId,
    ]);
    await owner.query("set local role provena_migrator");
    // The fixture activates its own prompts, and a real request made while
    // they are active would pin one. Refuse anything but freshly provisioned
    // local state: no active Member and no active Strategy prompt.
    await requireNoActiveLocalMembers({
      query: async (statement) => ({
        rows: (await owner.query<Record<string, unknown>>(statement)).rows,
      }),
    });
    const activePrompt = await owner.query<{ readonly count: number }>(
      `select pg_catalog.count(*)::integer as count
       from app.ai_prompt_versions as prompt_row
       where prompt_row.capability in (
           'strategy_generation', 'strategy_agent_response'
         )
         and prompt_row.activated_at is not null
         and prompt_row.retired_at is null`,
    );
    if (activePrompt.rows[0]?.count !== 0) fail();
    await owner.query(
      `insert into app.members (
         id, auth_user_id, email, display_name, status
       ) values ($1::uuid, $2::uuid, $3::text, $4::text, 'active')`,
      [
        fixture.memberId,
        fixture.authUserId,
        `strategy-integration-${fixtureSuffix}@example.invalid`,
        "Synthetic Strategy Operator",
      ],
    );
    await owner.query(
      `insert into app.companies (
         id, name, slug, status, time_zone, created_by_member_id
       ) values (
         $1::uuid, $2::text, $3::text, 'active', 'UTC', $4::uuid
       )`,
      [
        fixture.companyId,
        "Synthetic Strategy Company",
        `strategy-integration-${fixtureSuffix}`,
        fixture.memberId,
      ],
    );
    await owner.query(
      `insert into app.roles (
         id, company_id, title, status, time_zone, created_by_member_id,
         activated_at
       ) values (
         $1::uuid, $2::uuid, $3::text, 'active', 'UTC', $4::uuid,
         pg_catalog.transaction_timestamp()
       )`,
      [
        fixture.roleId,
        fixture.companyId,
        "Synthetic Strategy Role",
        fixture.memberId,
      ],
    );
    await owner.query(
      `insert into app.strategies (id, role_id, company_id)
       values ($1::uuid, $2::uuid, $3::uuid)`,
      [fixture.strategyId, fixture.roleId, fixture.companyId],
    );
    await owner.query(
      `insert into app.role_brains (id, role_id)
       values ($1::uuid, $2::uuid)`,
      [fixture.roleBrainId, fixture.roleId],
    );
    await owner.query(
      `insert into app.role_brain_versions (
         id, role_brain_id, version_number, source, schema_version,
         content_checksum, section_coverage_json, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 1, 'human_edit', 1,
         pg_catalog.repeat('a', 64), $3::jsonb, $4::uuid
       )`,
      [
        fixture.roleBrainVersionId,
        fixture.roleBrainId,
        JSON.stringify(roleCoverage),
        fixture.memberId,
      ],
    );
    await owner.query(
      `insert into app.role_brain_items (
         id, role_brain_version_id, stable_key, section, display_text,
         ordinal, origin_kind, created_by_member_id,
         evidence_exemption_reason
       ) values
         (
           $1::uuid, $2::uuid, 'must_have:synthetic', 'must_have',
           'Built outbound pipeline systems.', 0, 'human_authored', $3::uuid,
           'Synthetic local integration evidence.'
         ),
         (
           $4::uuid, $2::uuid, 'anti_pattern:synthetic', 'anti_pattern',
           'Current Account Executive title.', 0, 'human_authored', $3::uuid,
           'Synthetic local integration evidence.'
         )`,
      [
        fixture.roleBrainMustHaveItemId,
        fixture.roleBrainVersionId,
        fixture.memberId,
        fixture.roleBrainAntiPatternItemId,
      ],
    );
    await owner.query(
      `update app.role_brains
       set current_version_id = $1::uuid
       where id = $2::uuid`,
      [fixture.roleBrainVersionId, fixture.roleBrainId],
    );
    const approval = await owner.query<{ readonly outcome: string }>(
      `select approved.outcome
       from private.approve_role_brain(
         $1::uuid, $2::uuid, $3::uuid, 0::bigint, $4::uuid, $5::uuid
       ) as approved`,
      [
        fixture.memberId,
        fixture.authUserId,
        fixture.roleId,
        fixture.roleBrainVersionId,
        fixture.approvalCorrelationId,
      ],
    );
    if (approval.rows[0]?.outcome !== "approved") fail();

    await owner.query(
      `insert into app.company_brains (id, company_id)
       values ($1::uuid, $2::uuid)`,
      [fixture.companyBrainId, fixture.companyId],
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
        fixture.companyBrainVersionId,
        fixture.companyBrainId,
        JSON.stringify(companyCoverage),
        fixture.memberId,
      ],
    );
    await owner.query(
      `insert into app.company_brain_items (
         id, company_brain_version_id, section, display_text, ordinal,
         stable_key, origin_kind, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 'talent_source',
         'Operators from early-stage software companies.', 0,
         'talent_source:synthetic', 'human_authored', $3::uuid
       )`,
      [
        fixture.companyBrainItemId,
        fixture.companyBrainVersionId,
        fixture.memberId,
      ],
    );
    await owner.query(
      `update app.company_brains
       set current_version_id = $1::uuid
       where id = $2::uuid`,
      [fixture.companyBrainVersionId, fixture.companyBrainId],
    );
    await owner.query(
      `insert into app.ai_prompt_versions (
         id, capability, version_number, provider, model_default,
         prompt_template, output_schema_json, schema_hash, activated_at
       ) values (
         $1::uuid, 'strategy_generation', $2::integer, 'testkit',
         'strategy-generator-fake', 'Synthetic local-only Strategy prompt.',
         $3::jsonb, $4::text, pg_catalog.transaction_timestamp()
       )`,
      [
        fixture.promptId,
        fixture.promptVersionNumber,
        JSON.stringify(fakePromptOutputSchema),
        promptSchemaHash,
      ],
    );
    await owner.query(
      `insert into app.ai_prompt_versions (
         id, capability, version_number, provider, model_default,
         prompt_template, output_schema_json, schema_hash, activated_at
       ) values (
         $1::uuid, 'strategy_agent_response', $2::integer, 'testkit',
         'strategy-agent-fake', 'Synthetic local-only Strategy agent prompt.',
         $3::jsonb, $4::text, pg_catalog.transaction_timestamp()
       )`,
      [
        fixture.agentPromptId,
        fixture.agentPromptVersionNumber,
        JSON.stringify(fakePromptOutputSchema),
        promptSchemaHash,
      ],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function retireFixturePrompts(
  owner: Client,
  fixture: StrategyFixture,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(
      `update app.ai_prompt_versions as prompt_row
       set retired_at = pg_catalog.transaction_timestamp()
       where prompt_row.id = any($1::uuid[])
         and prompt_row.activated_at is not null
         and prompt_row.retired_at is null`,
      [[fixture.agentPromptId, fixture.promptId]],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function removeFixture(
  owner: Client,
  fixture: StrategyFixture,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `delete from app.strategy_message_sources
       where strategy_agent_turn_id in (
         select turn_row.job_run_id
         from app.strategy_agent_turns as turn_row
         where turn_row.strategy_id = $1::uuid
       )`,
      [fixture.strategyId],
    );
    await owner.query(
      `delete from app.strategy_change_proposals
       where strategy_id = $1::uuid`,
      [fixture.strategyId],
    );
    await owner.query(
      `delete from app.strategy_agent_turns
       where strategy_id = $1::uuid`,
      [fixture.strategyId],
    );
    await owner.query(
      `delete from app.strategy_messages
       where strategy_id = $1::uuid`,
      [fixture.strategyId],
    );
    await owner.query(
      `delete from app.strategy_conversations
       where strategy_id = $1::uuid`,
      [fixture.strategyId],
    );
    await owner.query(
      `delete from app.strategy_content_sources
       where strategy_version_id in (
         select version_row.id from app.strategy_versions as version_row
         where version_row.strategy_id = $1::uuid
       )`,
      [fixture.strategyId],
    );
    await owner.query(
      `delete from app.strategy_criteria
       where strategy_version_id in (
         select version_row.id from app.strategy_versions as version_row
         where version_row.strategy_id = $1::uuid
       )`,
      [fixture.strategyId],
    );
    await owner.query(
      `delete from app.strategy_approvals
       where strategy_version_id in (
         select version_row.id from app.strategy_versions as version_row
         where version_row.strategy_id = $1::uuid
       )`,
      [fixture.strategyId],
    );
    await owner.query(
      `delete from app.strategy_feedback_review_inputs
       where strategy_feedback_review_id in (
         select review_row.id
         from app.strategy_feedback_reviews as review_row
         where review_row.role_id = $1::uuid
       )`,
      [fixture.roleId],
    );
    await owner.query(
      `delete from app.strategy_feedback_reviews
       where role_id = $1::uuid`,
      [fixture.roleId],
    );
    await owner.query(
      `delete from app.strategy_expansion_proposals
       where role_id = $1::uuid`,
      [fixture.roleId],
    );
    await owner.query(
      `delete from app.feedback_events where role_id = $1::uuid`,
      [fixture.roleId],
    );
    await owner.query(
      `delete from app.ai_run_sources
       where ai_run_id in (
         select run_row.id
         from app.ai_runs as run_row
         join app.strategy_generation_jobs as detail_row
           on detail_row.job_run_id = run_row.job_run_id
         where detail_row.strategy_id = $1::uuid
       )`,
      [fixture.strategyId],
    );
    await owner.query(
      `delete from app.ai_run_sources
       where ai_run_id in (
         select run_row.id
         from app.ai_runs as run_row
         join app.job_runs as job_row on job_row.id = run_row.job_run_id
         where job_row.job_type = 'respond-to-strategy-message-v1'
           and job_row.subject_id = $1::uuid
       )`,
      [fixture.strategyId],
    );
    await owner.query(
      `delete from app.ai_runs
       where job_run_id in (
         select detail_row.job_run_id
         from app.strategy_generation_jobs as detail_row
         where detail_row.strategy_id = $1::uuid
       )`,
      [fixture.strategyId],
    );
    await owner.query(
      `delete from app.ai_runs
       where job_run_id in (
         select job_row.id
         from app.job_runs as job_row
         where job_row.job_type = 'respond-to-strategy-message-v1'
           and job_row.subject_id = $1::uuid
       )`,
      [fixture.strategyId],
    );
    await owner.query(
      `delete from app.operator_tasks
       where company_id = $1::uuid`,
      [fixture.companyId],
    );
    await owner.query(
      `delete from app.audit_events
       where member_id = $1::uuid
         or correlation_id = any($2::uuid[])`,
      [
        fixture.memberId,
        [
          fixture.agentConfirmationCorrelationId,
          fixture.agentCorrelationId,
          fixture.approvalCorrelationId,
          fixture.correlationId,
          fixture.directEditCorrelationId,
          fixture.roleBrainEditCorrelationId,
          fixture.strategyApprovalCorrelationId,
        ],
      ],
    );
    await owner.query(
      `delete from app.idempotency_records
       where idempotency_key = any($1::text[])
         or scope = any($2::text[])`,
      [
        [
          fixture.agentConfirmationIdempotencyKey,
          fixture.agentIdempotencyKey,
          fixture.directEditIdempotencyKey,
          fixture.idempotencyKey,
          fixture.roleBrainEditIdempotencyKey,
          fixture.strategyApprovalIdempotencyKey,
        ],
        [
          `strategy.agent_message:${fixture.memberId}:${fixture.strategyId}`,
          `strategy.approve:${fixture.memberId}:${fixture.strategyId}`,
          `strategy.edit:${fixture.memberId}:${fixture.strategyId}`,
          `strategy.proposal_confirm:${fixture.memberId}:${fixture.strategyId}`,
          `strategy.generate:${fixture.memberId}:${fixture.strategyId}`,
          `role_brain.edit:${fixture.memberId}:${fixture.roleId}`,
        ],
      ],
    );
    await owner.query(
      `delete from app.strategy_ai_submission_buckets
       where member_id = $1::uuid and role_id = $2::uuid`,
      [fixture.memberId, fixture.roleId],
    );
    await owner.query(
      `delete from app.strategy_generation_jobs
       where strategy_id = $1::uuid`,
      [fixture.strategyId],
    );
    await owner.query(
      `delete from app.outbox_events
       where aggregate_type = 'strategy'
         and aggregate_id = $1::uuid`,
      [fixture.strategyId],
    );
    await owner.query(
      `delete from app.job_runs
       where job_type in (
           'generate-strategy-v1', 'respond-to-strategy-message-v1'
         )
         and subject_type = 'strategy'
         and subject_id = $1::uuid`,
      [fixture.strategyId],
    );
    await owner.query(
      `delete from app.strategy_versions where strategy_id = $1::uuid`,
      [fixture.strategyId],
    );
    await owner.query(`delete from app.strategies where id = $1::uuid`, [
      fixture.strategyId,
    ]);
    await owner.query(
      `delete from app.role_brain_item_evidence
       where role_brain_item_id in (
         select item_row.id
         from app.role_brain_items as item_row
         join app.role_brain_versions as version_row
           on version_row.id = item_row.role_brain_version_id
         where version_row.role_brain_id = $1::uuid
       )`,
      [fixture.roleBrainId],
    );
    await owner.query(
      `delete from app.role_brain_approvals
       where role_brain_version_id in (
         select id from app.role_brain_versions where role_brain_id = $1::uuid
       )`,
      [fixture.roleBrainId],
    );
    await owner.query(
      `delete from app.role_brain_items
       where role_brain_version_id in (
         select id from app.role_brain_versions where role_brain_id = $1::uuid
       )`,
      [fixture.roleBrainId],
    );
    await owner.query(
      `delete from app.role_brain_versions where role_brain_id = $1::uuid`,
      [fixture.roleBrainId],
    );
    await owner.query(`delete from app.role_brains where id = $1::uuid`, [
      fixture.roleBrainId,
    ]);
    await owner.query(
      `delete from app.company_brain_sources
       where company_brain_version_id = $1::uuid`,
      [fixture.companyBrainVersionId],
    );
    await owner.query(
      `delete from app.company_brain_items
       where company_brain_version_id = $1::uuid`,
      [fixture.companyBrainVersionId],
    );
    await owner.query(
      `delete from app.company_brain_versions where id = $1::uuid`,
      [fixture.companyBrainVersionId],
    );
    await owner.query(`delete from app.company_brains where id = $1::uuid`, [
      fixture.companyBrainId,
    ]);
    await owner.query(`delete from app.roles where id = $1::uuid`, [
      fixture.roleId,
    ]);
    await owner.query(`delete from app.companies where id = $1::uuid`, [
      fixture.companyId,
    ]);
    await owner.query(`delete from app.members where id = $1::uuid`, [
      fixture.memberId,
    ]);
    await owner.query(
      `delete from app.ai_prompt_versions where id = any($1::uuid[])`,
      [[fixture.agentPromptId, fixture.promptId]],
    );
    await owner.query("reset role");
    await owner.query(`delete from auth.users where id = $1::uuid`, [
      fixture.authUserId,
    ]);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail();
  }
  return value as Record<string, unknown>;
}

async function readPersistedState(
  owner: Client,
  fixture: StrategyFixture,
  jobId: string,
  outboxEventId: string,
): Promise<PersistedStrategyState> {
  const result = await owner.query<PersistedStrategyState>(
    `select
       (
         select pg_catalog.count(*)::integer
         from app.strategy_versions as version_row
         where version_row.strategy_id = $1::uuid
       ) as strategy_version_count,
       (
         select version_row.schema_version
         from app.strategies as strategy_row
         join app.strategy_versions as version_row
           on version_row.id = strategy_row.current_version_id
         where strategy_row.id = $1::uuid
       ) as strategy_version_schema,
       (
         select strategy_row.latest_approved_version_id::text
         from app.strategies as strategy_row
         where strategy_row.id = $1::uuid
       ) as strategy_latest_approved_version_id,
       (
         select pg_catalog.count(*)::integer
         from app.strategy_approvals as approval_row
         join app.strategy_versions as version_row
           on version_row.id = approval_row.strategy_version_id
         where version_row.strategy_id = $1::uuid
       ) as strategy_approval_count,
       (
         select pg_catalog.count(*)::integer
         from app.feedback_events as feedback_row
         where feedback_row.role_id = $2::uuid
       ) as feedback_count,
       (
         select pg_catalog.count(*)::integer
         from app.strategy_feedback_reviews as review_row
         where review_row.role_id = $2::uuid
       ) as strategy_feedback_review_count,
       (
         select job_row.status::text from app.job_runs as job_row
         where job_row.id = $3::uuid
       ) as job_status,
       (
         select event_row.status::text from app.outbox_events as event_row
         where event_row.id = $4::uuid
       ) as outbox_status,
       (
         select detail_row.result_strategy_version_id::text
         from app.strategy_generation_jobs as detail_row
         where detail_row.job_run_id = $3::uuid
       ) as result_version_id`,
    [fixture.strategyId, fixture.roleId, jobId, outboxEventId],
  );
  if (result.rows.length !== 1) fail();
  return result.rows[0]!;
}

async function exerciseStrategyWorkflow(
  owner: Client,
  web: Database,
  worker: Database,
  fixture: StrategyFixture,
  signal: AbortSignal,
): Promise<void> {
  requireNotAborted(signal);
  const requested = await requestStrategyGeneration(web, {
    actorAuthUserId: fixture.authUserId,
    actorMemberId: fixture.memberId,
    correlationId: fixture.correlationId,
    expectedCompanyBrainVersionId: fixture.companyBrainVersionId,
    expectedRoleBrainVersionId: fixture.roleBrainVersionId,
    expectedStrategyLockVersion: 0,
    expectedStrategyVersionId: null,
    idempotencyKey: fixture.idempotencyKey,
    roleId: fixture.roleId,
  });
  if (!requested.ok || requested.generation.wasReplayed) fail();
  requireNotAborted(signal);

  const publications: Parameters<OutboxEventPublisherPort["publish"]>[0][] = [];
  const publisher: OutboxEventPublisherPort = Object.freeze({
    publish: async (
      candidate: Parameters<OutboxEventPublisherPort["publish"]>[0],
    ) => {
      publications.push(candidate);
      return Object.freeze({
        externalEventId: candidate.externalEventId,
        outcome: "accepted" as const,
      });
    },
  });
  const harness = createStrategyTestHarness(worker, {
    agent: { scenario: "proposed_change" },
    claimToken: randomUUID(),
    now: new Date(),
    publisher,
    workflowRunId: randomUUID(),
  });

  const dispatched = await harness.dispatcherEngine.execute({
    events: [
      { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
    ],
  });
  requireNotAborted(signal);
  const dispatchResult = requireRecord(dispatched.result);
  if (
    dispatched.error !== undefined ||
    dispatchResult.claimLostCount !== 0 ||
    dispatchResult.claimedCount !== 1 ||
    dispatchResult.deadLetteredCount !== 0 ||
    dispatchResult.publishedCount !== 1 ||
    dispatchResult.recoveredCount !== 0 ||
    dispatchResult.retryScheduledCount !== 0 ||
    publications.length !== 1
  ) {
    fail();
  }

  const publication = publications[0]!;

  const envelope = strategyGenerationRequestedEnvelopeSchema.safeParse(
    publication.envelope,
  );
  if (
    !envelope.success ||
    publication.eventName !== "provena/strategy.generate.requested.v1" ||
    publication.externalEventId !== requested.generation.outboxEventId ||
    publication.lane !== "bulk" ||
    envelope.data.recordId !== requested.generation.jobId ||
    envelope.data.outboxEventId !== requested.generation.outboxEventId ||
    envelope.data.roleId !== fixture.roleId ||
    envelope.data.companyId !== fixture.companyId ||
    envelope.data.correlationId !== fixture.correlationId
  ) {
    fail();
  }

  const generated = await harness.generatorEngine.execute({
    events: [
      {
        data: envelope.data,
        name: "provena/strategy.generate.requested.v1",
      },
    ],
  });
  requireNotAborted(signal);
  const generationResult = requireRecord(generated.result);
  if (
    generated.error !== undefined ||
    generationResult.jobId !== requested.generation.jobId ||
    generationResult.outcome !== "completed" ||
    typeof generationResult.versionId !== "string" ||
    generationResult.versionNumber !== 1 ||
    generationResult.filterCount !== 4 ||
    generationResult.criterionCount !== 3 ||
    generationResult.sourceCount !== 7 ||
    harness.strategyGenerator.invocationCount() !== 1
  ) {
    fail();
  }

  const duplicate = await harness.generatorEngine.execute({
    events: [
      {
        data: envelope.data,
        name: "provena/strategy.generate.requested.v1",
      },
    ],
  });
  const duplicateResult = requireRecord(duplicate.result);
  if (
    duplicate.error !== undefined ||
    duplicateResult.jobId !== requested.generation.jobId ||
    duplicateResult.outcome !== "completed" ||
    duplicateResult.versionId !== generationResult.versionId ||
    harness.strategyGenerator.invocationCount() !== 1
  ) {
    fail();
  }

  const workspace = await loadStrategyWorkspace(web, {
    actorAuthUserId: fixture.authUserId,
    actorMemberId: fixture.memberId,
    roleId: fixture.roleId,
  });
  requireNotAborted(signal);
  if (
    !workspace.ok ||
    workspace.workspace.state !== "generated_unreviewed" ||
    workspace.workspace.generationEligible !== false ||
    workspace.workspace.currentVersion?.id !== generationResult.versionId ||
    workspace.workspace.currentVersion.schemaVersion !== 2 ||
    workspace.workspace.currentVersion.versionNumber !== 1 ||
    workspace.workspace.latestApproval !== null ||
    workspace.workspace.latestGeneration?.jobId !==
      requested.generation.jobId ||
    workspace.workspace.latestGeneration.status !== "succeeded" ||
    workspace.workspace.latestGeneration.outboxEventId !==
      requested.generation.outboxEventId
  ) {
    fail();
  }

  const persisted = await readPersistedState(
    owner,
    fixture,
    requested.generation.jobId,
    requested.generation.outboxEventId,
  );
  requireNotAborted(signal);
  if (
    persisted.strategy_version_count !== 1 ||
    persisted.strategy_version_schema !== 2 ||
    persisted.strategy_latest_approved_version_id !== null ||
    persisted.strategy_approval_count !== 0 ||
    persisted.feedback_count !== 0 ||
    persisted.strategy_feedback_review_count !== 0 ||
    persisted.job_status !== "succeeded" ||
    persisted.outbox_status !== "succeeded" ||
    persisted.result_version_id !== generationResult.versionId
  ) {
    fail();
  }

  const generatedVersion = workspace.workspace.currentVersion;
  const generatedRoot = workspace.workspace.strategy;
  if (
    generatedVersion === null ||
    generatedVersion.content === null ||
    generatedVersion.contentChecksum === null ||
    generatedVersion.groundingChecksum === null ||
    generatedRoot === null
  ) {
    fail();
  }

  const directEditReason = "Clarify the early-stage review criterion.";
  let changedDirectCriterion = false;
  const directlyEditedCriteria = Object.freeze({
    items: Object.freeze(
      generatedVersion.content.criteria.items.map((criterion) => {
        if (criterion.id !== "early_stage") return criterion;
        changedDirectCriterion = true;
        return Object.freeze({
          ...criterion,
          description:
            "Prioritize hands-on experience in early-stage operating environments.",
        });
      }),
    ),
    schemaVersion: 1 as const,
  }) satisfies StrategyCriteriaV1;
  if (!changedDirectCriterion) fail();

  const edited = await editStrategy(web, {
    actorAuthUserId: fixture.authUserId,
    actorMemberId: fixture.memberId,
    correlationId: fixture.directEditCorrelationId,
    edit: Object.freeze({
      changeKind: "criteria" as const,
      criteria: directlyEditedCriteria,
      schemaVersion: 1 as const,
    }),
    expectedContentChecksum: generatedVersion.contentChecksum,
    expectedCurrentVersionId: generatedVersion.id,
    expectedRootLockVersion: generatedRoot.lockVersion,
    idempotencyKey: fixture.directEditIdempotencyKey,
    reason: directEditReason,
    roleId: fixture.roleId,
  });
  requireNotAborted(signal);
  if (
    !edited.ok ||
    edited.outcome !== "created" ||
    edited.version.replayed ||
    edited.version.strategyId !== fixture.strategyId ||
    edited.version.versionNumber !== 2 ||
    edited.version.rootLockVersion !== generatedRoot.lockVersion + 1 ||
    edited.version.contentChecksum === generatedVersion.contentChecksum ||
    edited.version.groundingChecksum === generatedVersion.groundingChecksum
  ) {
    fail();
  }

  const editedWorkspace = await loadStrategyWorkspace(web, {
    actorAuthUserId: fixture.authUserId,
    actorMemberId: fixture.memberId,
    roleId: fixture.roleId,
  });
  requireNotAborted(signal);
  if (!editedWorkspace.ok) fail();
  const editedVersion = editedWorkspace.workspace.currentVersion;
  const editedRoot = editedWorkspace.workspace.strategy;
  if (
    editedWorkspace.workspace.state !== "changed_unreviewed" ||
    editedVersion === null ||
    editedVersion.id !== edited.version.id ||
    editedVersion.versionNumber !== 2 ||
    editedVersion.parentVersionId !== generatedVersion.id ||
    editedVersion.creationChannel !== "direct_edit" ||
    editedVersion.reason !== directEditReason ||
    editedVersion.content === null ||
    editedVersion.contentChecksum !== edited.version.contentChecksum ||
    editedVersion.groundingChecksum !== edited.version.groundingChecksum ||
    editedVersion.content.criteria.items.find(
      (criterion) => criterion.id === "early_stage",
    )?.description !==
      "Prioritize hands-on experience in early-stage operating environments." ||
    editedWorkspace.workspace.latestApproval !== null ||
    editedRoot === null ||
    editedRoot.lockVersion !== edited.version.rootLockVersion
  ) {
    fail();
  }

  const preapprovalReadiness = await loadApprovedStrategyForSourcing(worker, {
    roleId: fixture.roleId,
  });
  requireNotAborted(signal);
  if (
    !preapprovalReadiness.ok ||
    preapprovalReadiness.outcome !== "not_ready" ||
    preapprovalReadiness.reason !== "strategy_unapproved" ||
    Object.keys(preapprovalReadiness).sort().join(",") !== "ok,outcome,reason"
  ) {
    fail();
  }

  const agentMessage =
    "Yes, raise the first positive review criterion for this Strategy.";
  const submitted = await submitStrategyAgentMessage(web, {
    actorAuthUserId: fixture.authUserId,
    actorMemberId: fixture.memberId,
    conversationId: null,
    correlationId: fixture.agentCorrelationId,
    expectedCompanyBrainVersionId: fixture.companyBrainVersionId,
    expectedContentChecksum: editedVersion.contentChecksum,
    expectedCurrentVersionId: editedVersion.id,
    expectedRoleBrainVersionId: fixture.roleBrainVersionId,
    expectedRootLockVersion: editedRoot.lockVersion,
    idempotencyKey: fixture.agentIdempotencyKey,
    message: agentMessage,
    roleId: fixture.roleId,
  });
  if (!submitted.ok || submitted.turn.wasReplayed) fail();

  const agentDispatched = await harness.dispatcherEngine.execute({
    events: [
      { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
    ],
  });
  requireNotAborted(signal);
  const agentDispatchResult = requireRecord(agentDispatched.result);
  const publicationSnapshot = Array.from(publications);
  if (
    agentDispatched.error !== undefined ||
    agentDispatchResult.claimLostCount !== 0 ||
    agentDispatchResult.claimedCount !== 1 ||
    agentDispatchResult.deadLetteredCount !== 0 ||
    agentDispatchResult.publishedCount !== 1 ||
    agentDispatchResult.recoveredCount !== 0 ||
    agentDispatchResult.retryScheduledCount !== 0 ||
    publicationSnapshot.length !== 2
  ) {
    fail();
  }

  const agentPublication = publicationSnapshot[1]!;
  const agentEnvelope = strategyAgentRequestedEnvelopeSchema.safeParse(
    agentPublication.envelope,
  );
  if (
    !agentEnvelope.success ||
    agentPublication.eventName !==
      "provena/strategy-agent.respond.requested.v1" ||
    agentPublication.externalEventId !== submitted.turn.outboxEventId ||
    agentPublication.lane !== "interactive" ||
    agentEnvelope.data.recordId !== submitted.turn.jobId ||
    agentEnvelope.data.causationId !== submitted.turn.memberMessageId ||
    agentEnvelope.data.roleId !== fixture.roleId ||
    agentEnvelope.data.companyId !== fixture.companyId ||
    agentEnvelope.data.correlationId !== fixture.agentCorrelationId
  ) {
    fail();
  }

  const responded = await harness.responderEngine.execute({
    events: [
      {
        data: agentEnvelope.data,
        name: "provena/strategy-agent.respond.requested.v1",
      },
    ],
  });
  requireNotAborted(signal);
  const responseResult = requireRecord(responded.result);
  if (
    responded.error !== undefined ||
    responseResult.jobId !== submitted.turn.jobId ||
    responseResult.outcome !== "completed" ||
    typeof responseResult.assistantMessageId !== "string" ||
    typeof responseResult.proposalId !== "string" ||
    responseResult.proposalStatus !== "pending" ||
    typeof responseResult.sourceCount !== "number" ||
    responseResult.sourceCount < 1 ||
    harness.strategyAgent.invocationCount() !== 1
  ) {
    fail();
  }

  const responseReplay = await harness.responderEngine.execute({
    events: [
      {
        data: agentEnvelope.data,
        name: "provena/strategy-agent.respond.requested.v1",
      },
    ],
  });
  const responseReplayResult = requireRecord(responseReplay.result);
  if (
    responseReplay.error !== undefined ||
    responseReplayResult.outcome !== "completed" ||
    responseReplayResult.assistantMessageId !==
      responseResult.assistantMessageId ||
    responseReplayResult.proposalId !== responseResult.proposalId ||
    responseReplayResult.proposalStatus !== "pending" ||
    harness.strategyAgent.invocationCount() !== 1
  ) {
    fail();
  }

  const conversation = await loadStrategyConversation(web, {
    actorAuthUserId: fixture.authUserId,
    actorMemberId: fixture.memberId,
    beforeMessageId: null,
    beforeSequenceNumber: null,
    roleId: fixture.roleId,
  });
  if (
    !conversation.ok ||
    conversation.conversation === null ||
    conversation.conversation.conversationId !==
      submitted.turn.conversationId ||
    conversation.conversation.messages.length !== 2
  ) {
    fail();
  }
  const assistantMessage = conversation.conversation.messages[1];
  if (
    assistantMessage?.id !== responseResult.assistantMessageId ||
    assistantMessage.messageRole !== "assistant" ||
    assistantMessage.assistantKind !== "proposed_change" ||
    assistantMessage.proposal?.id !== responseResult.proposalId ||
    assistantMessage.proposal.status !== "pending"
  ) {
    fail();
  }

  const pendingProposalWorkspace = await loadStrategyWorkspace(web, {
    actorAuthUserId: fixture.authUserId,
    actorMemberId: fixture.memberId,
    roleId: fixture.roleId,
  });
  if (
    !pendingProposalWorkspace.ok ||
    pendingProposalWorkspace.workspace.currentVersion?.id !==
      editedVersion.id ||
    pendingProposalWorkspace.workspace.currentVersion.versionNumber !== 2 ||
    pendingProposalWorkspace.workspace.strategy?.lockVersion !==
      editedRoot.lockVersion
  ) {
    fail();
  }

  const confirmed = await confirmStrategyChangeProposal(web, {
    actorAuthUserId: fixture.authUserId,
    actorMemberId: fixture.memberId,
    correlationId: fixture.agentConfirmationCorrelationId,
    expectedContentChecksum: editedVersion.contentChecksum,
    expectedCurrentVersionId: editedVersion.id,
    expectedRootLockVersion: editedRoot.lockVersion,
    idempotencyKey: fixture.agentConfirmationIdempotencyKey,
    proposalChecksum: assistantMessage.proposal.proposalChecksum,
    proposalId: assistantMessage.proposal.id,
    roleId: fixture.roleId,
    warningAcknowledged: false,
  });
  if (
    !confirmed.ok ||
    confirmed.outcome !== "confirmed" ||
    confirmed.resolution.replayed ||
    confirmed.resolution.versionNumber !== 3 ||
    confirmed.resolution.versionId === null ||
    confirmed.resolution.rootLockVersion !== editedRoot.lockVersion + 1
  ) {
    fail();
  }

  const confirmedConversation = await loadStrategyConversation(web, {
    actorAuthUserId: fixture.authUserId,
    actorMemberId: fixture.memberId,
    beforeMessageId: null,
    beforeSequenceNumber: null,
    roleId: fixture.roleId,
  });
  const confirmedProposal = confirmedConversation.ok
    ? confirmedConversation.conversation?.messages[1]?.proposal
    : null;
  if (
    confirmedProposal?.status !== "confirmed" ||
    confirmedProposal.appliedStrategyVersionId !==
      confirmed.resolution.versionId ||
    confirmedProposal.appliedStrategyVersionNumber !== 3 ||
    confirmedProposal.resolutionCode !== "member_confirmed"
  ) {
    fail();
  }

  const confirmedWorkspace = await loadStrategyWorkspace(web, {
    actorAuthUserId: fixture.authUserId,
    actorMemberId: fixture.memberId,
    roleId: fixture.roleId,
  });
  requireNotAborted(signal);
  if (!confirmedWorkspace.ok) fail();
  const confirmedVersion = confirmedWorkspace.workspace.currentVersion;
  const confirmedRoot = confirmedWorkspace.workspace.strategy;
  if (
    confirmedWorkspace.workspace.state !== "changed_unreviewed" ||
    confirmedVersion === null ||
    confirmedVersion.id !== confirmed.resolution.versionId ||
    confirmedVersion.versionNumber !== 3 ||
    confirmedVersion.parentVersionId !== editedVersion.id ||
    confirmedVersion.creationChannel !== "agent_confirmed" ||
    confirmedVersion.reason !== agentMessage ||
    confirmedVersion.content === null ||
    confirmedVersion.grounding === null ||
    confirmedVersion.contentChecksum !== confirmed.resolution.contentChecksum ||
    confirmedVersion.groundingChecksum !==
      confirmed.resolution.groundingChecksum ||
    confirmedWorkspace.workspace.latestApproval !== null ||
    confirmedRoot === null ||
    confirmedRoot.lockVersion !== confirmed.resolution.rootLockVersion
  ) {
    fail();
  }
  const inheritedDirectEditGrounding = confirmedVersion.grounding.entries.find(
    (entry) => entry.block === "criteria" && entry.itemKey === "early_stage",
  );
  const agentChangedGrounding = confirmedVersion.grounding.entries.find(
    (entry) =>
      entry.block === "criteria" && entry.itemKey === "outbound_builder",
  );
  if (
    JSON.stringify(inheritedDirectEditGrounding?.sources) !==
      JSON.stringify([
        {
          contentChecksum: createHash("sha256")
            .update(directEditReason)
            .digest("hex"),
          sourceKey: "strategy_direct_edit_reason",
          sourceKind: "human_reason",
        },
      ]) ||
    JSON.stringify(agentChangedGrounding?.sources) !==
      JSON.stringify([
        {
          contentChecksum: createHash("sha256")
            .update(agentMessage)
            .digest("hex"),
          sourceKey: "strategy_agent_member_message",
          sourceKind: "member_message",
        },
      ])
  ) {
    fail();
  }

  const approvalCommand = {
    actorAuthUserId: fixture.authUserId,
    actorMemberId: fixture.memberId,
    correlationId: fixture.strategyApprovalCorrelationId,
    expectedContentChecksum: confirmedVersion.contentChecksum,
    expectedCurrentVersionId: confirmedVersion.id,
    expectedRootLockVersion: confirmedRoot.lockVersion,
    idempotencyKey: fixture.strategyApprovalIdempotencyKey,
    reviewConfirmed: true,
    roleId: fixture.roleId,
  } as const;
  const approved = await approveStrategy(web, approvalCommand);
  requireNotAborted(signal);
  if (
    !approved.ok ||
    approved.outcome !== "created" ||
    approved.approval.replayed ||
    approved.approval.strategyId !== fixture.strategyId ||
    approved.approval.versionId !== confirmedVersion.id ||
    approved.approval.versionNumber !== 3 ||
    approved.approval.rootLockVersion !== confirmedRoot.lockVersion + 1
  ) {
    fail();
  }

  const approvalReplay = await approveStrategy(web, approvalCommand);
  if (
    !approvalReplay.ok ||
    approvalReplay.outcome !== "replayed" ||
    !approvalReplay.approval.replayed ||
    approvalReplay.approval.approvalId !== approved.approval.approvalId ||
    approvalReplay.approval.versionId !== approved.approval.versionId ||
    approvalReplay.approval.rootLockVersion !==
      approved.approval.rootLockVersion
  ) {
    fail();
  }

  const approvedWorkspace = await loadStrategyWorkspace(web, {
    actorAuthUserId: fixture.authUserId,
    actorMemberId: fixture.memberId,
    roleId: fixture.roleId,
  });
  requireNotAborted(signal);
  if (
    !approvedWorkspace.ok ||
    approvedWorkspace.workspace.state !== "approved" ||
    approvedWorkspace.workspace.currentVersion?.id !== confirmedVersion.id ||
    approvedWorkspace.workspace.currentVersion.contentChecksum !==
      confirmedVersion.contentChecksum ||
    approvedWorkspace.workspace.latestApproval?.id !==
      approved.approval.approvalId ||
    approvedWorkspace.workspace.latestApproval.versionId !==
      confirmedVersion.id ||
    approvedWorkspace.workspace.latestApproval.contentChecksum !==
      confirmedVersion.contentChecksum ||
    approvedWorkspace.workspace.strategy?.lockVersion !==
      approved.approval.rootLockVersion
  ) {
    fail();
  }

  const finalReadiness = await loadApprovedStrategyForSourcing(worker, {
    roleId: fixture.roleId,
  });
  requireNotAborted(signal);
  if (
    !finalReadiness.ok ||
    finalReadiness.outcome !== "ready" ||
    finalReadiness.strategy.approvalId !== approved.approval.approvalId ||
    finalReadiness.strategy.approvedAt !==
      approved.approval.approvedAt.toISOString() ||
    finalReadiness.strategy.companyBrainVersionId !==
      fixture.companyBrainVersionId ||
    finalReadiness.strategy.companyId !== fixture.companyId ||
    finalReadiness.strategy.contentChecksum !==
      confirmedVersion.contentChecksum ||
    finalReadiness.strategy.criteriaSchemaVersion !== 1 ||
    finalReadiness.strategy.filtersSchemaVersion !== 1 ||
    finalReadiness.strategy.groundingChecksum !==
      confirmedVersion.groundingChecksum ||
    finalReadiness.strategy.mappingContractId !==
      "crust-person-search-2025-11-01.strategy-filters-v1" ||
    finalReadiness.strategy.roleBrainVersionId !== fixture.roleBrainVersionId ||
    finalReadiness.strategy.roleId !== fixture.roleId ||
    finalReadiness.strategy.strategyId !== fixture.strategyId ||
    finalReadiness.strategy.strategyRootLockVersion !==
      approved.approval.rootLockVersion ||
    finalReadiness.strategy.strategyVersionId !== confirmedVersion.id ||
    JSON.stringify(finalReadiness.strategy.content) !==
      JSON.stringify(confirmedVersion.content) ||
    JSON.stringify(finalReadiness.strategy.grounding) !==
      JSON.stringify(confirmedVersion.grounding)
  ) {
    fail();
  }

  const finalState = await owner.query<{
    readonly a4_job_count: number;
    readonly a4_job_succeeded_count: number;
    readonly a4_outbox_count: number;
    readonly a4_outbox_succeeded_count: number;
    readonly agent_confirmation_feedback_count: number;
    readonly current_version_id: string | null;
    readonly direct_edit_feedback_count: number;
    readonly feedback_count: number;
    readonly latest_approved_version_id: string | null;
    readonly message_count: number;
    readonly proposal_confirmed_count: number;
    readonly proposal_count: number;
    readonly strategy_approval_count: number;
    readonly strategy_feedback_review_count: number;
    readonly strategy_version_count: number;
  }>(
    `select
       (select pg_catalog.count(*)::integer
        from app.strategy_versions where strategy_id = $1::uuid)
         as strategy_version_count,
       (select pg_catalog.count(*)::integer
        from app.strategy_messages where strategy_id = $1::uuid)
         as message_count,
       (select pg_catalog.count(*)::integer
        from app.strategy_change_proposals where strategy_id = $1::uuid)
         as proposal_count,
       (select pg_catalog.count(*)::integer
        from app.strategy_change_proposals where strategy_id = $1::uuid
          and status = 'confirmed') as proposal_confirmed_count,
       (select pg_catalog.count(*)::integer
        from app.strategy_approvals as approval_row
        join app.strategy_versions as version_row
          on version_row.id = approval_row.strategy_version_id
        where version_row.strategy_id = $1::uuid)
         as strategy_approval_count,
       (select pg_catalog.count(*)::integer
        from app.feedback_events where role_id = $2::uuid)
         as feedback_count,
       (select pg_catalog.count(*)::integer
        from app.feedback_events where role_id = $2::uuid
          and source_type = 'strategy_direct_edit')
         as direct_edit_feedback_count,
       (select pg_catalog.count(*)::integer
        from app.feedback_events where role_id = $2::uuid
          and source_type = 'strategy_agent_confirmation')
         as agent_confirmation_feedback_count,
       (select pg_catalog.count(*)::integer
        from app.strategy_feedback_reviews where role_id = $2::uuid)
         as strategy_feedback_review_count,
       (select pg_catalog.count(*)::integer
        from app.job_runs where subject_id = $1::uuid
          and job_type in (
            'generate-strategy-v1', 'respond-to-strategy-message-v1'
          )) as a4_job_count,
       (select pg_catalog.count(*)::integer
        from app.job_runs where subject_id = $1::uuid
          and job_type in (
            'generate-strategy-v1', 'respond-to-strategy-message-v1'
          ) and status = 'succeeded') as a4_job_succeeded_count,
       (select pg_catalog.count(*)::integer
        from app.outbox_events where aggregate_id = $1::uuid
          and aggregate_type = 'strategy'
          and event_type in (
            'provena/strategy.generate.requested.v1',
            'provena/strategy-agent.respond.requested.v1'
          )) as a4_outbox_count,
       (select pg_catalog.count(*)::integer
        from app.outbox_events where aggregate_id = $1::uuid
          and aggregate_type = 'strategy'
          and event_type in (
            'provena/strategy.generate.requested.v1',
            'provena/strategy-agent.respond.requested.v1'
          ) and status = 'succeeded') as a4_outbox_succeeded_count,
       (select current_version_id::text from app.strategies
        where id = $1::uuid) as current_version_id,
       (select latest_approved_version_id::text from app.strategies
        where id = $1::uuid) as latest_approved_version_id`,
    [fixture.strategyId, fixture.roleId],
  );
  if (
    finalState.rows[0]?.strategy_version_count !== 3 ||
    finalState.rows[0].message_count !== 2 ||
    finalState.rows[0].proposal_count !== 1 ||
    finalState.rows[0].proposal_confirmed_count !== 1 ||
    finalState.rows[0].strategy_approval_count !== 1 ||
    finalState.rows[0].feedback_count !== 2 ||
    finalState.rows[0].direct_edit_feedback_count !== 1 ||
    finalState.rows[0].agent_confirmation_feedback_count !== 1 ||
    finalState.rows[0].strategy_feedback_review_count !== 0 ||
    finalState.rows[0].a4_job_count !== 2 ||
    finalState.rows[0].a4_job_succeeded_count !== 2 ||
    finalState.rows[0].a4_outbox_count !== 2 ||
    finalState.rows[0].a4_outbox_succeeded_count !== 2 ||
    finalState.rows[0].current_version_id !== confirmedVersion.id ||
    finalState.rows[0].latest_approved_version_id !== confirmedVersion.id
  ) {
    fail();
  }

  const roleBrainApproval = await loadRoleBrainApproval(web, {
    actorAuthUserId: fixture.authUserId,
    actorMemberId: fixture.memberId,
    roleId: fixture.roleId,
  });
  if (!roleBrainApproval.ok) fail();
  const roleBrainEdit = await editRoleBrain(web, {
    actorAuthUserId: fixture.authUserId,
    actorMemberId: fixture.memberId,
    correlationId: fixture.roleBrainEditCorrelationId,
    expectedCurrentVersionId: fixture.roleBrainVersionId,
    expectedLockVersion: roleBrainApproval.approval.lockVersion,
    idempotencyKey: fixture.roleBrainEditIdempotencyKey,
    roleId: fixture.roleId,
    snapshot: roleBrainSections.map((section) => ({
      coverage:
        section === "must_have" || section === "anti_pattern"
          ? ("covered" as const)
          : ("not_covered" as const),
      items:
        section === "must_have"
          ? [
              {
                displayText: "Built durable outbound pipeline systems.",
                evidenceExemptionReason:
                  "Synthetic local integration evidence.",
                evidenceLineIds: [],
                sourceItemId: fixture.roleBrainMustHaveItemId,
              },
            ]
          : section === "anti_pattern"
            ? [
                {
                  displayText: "Current Account Executive title.",
                  evidenceExemptionReason:
                    "Synthetic local integration evidence.",
                  evidenceLineIds: [],
                  sourceItemId: fixture.roleBrainAntiPatternItemId,
                },
              ]
            : [],
      section,
    })),
  });
  if (!roleBrainEdit.ok || roleBrainEdit.version.versionNumber !== 2) fail();

  const relockedReadiness = await loadApprovedStrategyForSourcing(worker, {
    roleId: fixture.roleId,
  });
  if (
    !relockedReadiness.ok ||
    relockedReadiness.outcome !== "not_ready" ||
    relockedReadiness.reason !== "role_brain_not_approved" ||
    Object.keys(relockedReadiness).sort().join(",") !== "ok,outcome,reason"
  ) {
    fail();
  }
}

export async function verifyStrategyGenerationIntegration(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) {
    reportWorkflowRuntimeChildFailure("prepare");
    fail();
  }

  const owner = new Client({
    application_name: "provena_strategy_integration_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  const fixture = createFixture();
  let web: Database | undefined;
  let worker: Database | undefined;
  let ownerConnected = false;
  let fixtureInserted = false;
  let failed = false;
  const termination = new AbortController();
  const handleTermination = () => {
    failed = true;
    termination.abort();
  };
  process.once("SIGTERM", handleTermination);
  let stage: WorkflowRuntimeChildStage = "topology";
  const cleanupFailed = (caught?: unknown): void => {
    reportWorkflowRuntimeChildFailure("cleanup", caught);
    failed = true;
  };

  try {
    await requireReadyTopology(prepared.session.runtime);
    requireNotAborted(termination.signal);
    stage = "fixture";
    await owner.connect();
    ownerConnected = true;
    requireNotAborted(termination.signal);
    web = createDatabase(localWebDatabaseUrl, { runtime: "web" });
    worker = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
    requireNotAborted(termination.signal);
    await insertFixture(owner, fixture);
    fixtureInserted = true;
    requireNotAborted(termination.signal);
    stage = "exercise";
    await exerciseStrategyWorkflow(
      owner,
      web,
      worker,
      fixture,
      termination.signal,
    );
  } catch (caught) {
    reportWorkflowRuntimeChildFailure(stage, caught);
    failed = true;
  } finally {
    if (worker !== undefined) {
      await worker.close().catch(cleanupFailed);
    }
    if (web !== undefined) await web.close().catch(cleanupFailed);
    if (ownerConnected && fixtureInserted) {
      // Retire in its own transaction first: a refused removal rolls back
      // whole, and the fake prompts must not stay active either way.
      await retireFixturePrompts(owner, fixture).catch(cleanupFailed);
      await removeFixture(owner, fixture).catch(cleanupFailed);
    }
    if (ownerConnected) await owner.end().catch(cleanupFailed);
    if (!prepared.session.dispose()) cleanupFailed();
    process.removeListener("SIGTERM", handleTermination);
  }

  if (failed) fail();
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void verifyStrategyGenerationIntegration()
    .then(() => {
      console.log("Local Strategy workflow integration check passed.");
    })
    .catch(() => {
      console.error(integrationFailureMessage);
      process.exitCode = 1;
    });
}
