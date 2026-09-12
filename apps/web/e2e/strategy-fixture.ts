import { createHash, randomUUID } from "node:crypto";

import {
  strategyReadinessFailureReasons,
  type StrategyReadinessFailureReason,
} from "@provena/domain";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { syntheticPromptVersionFloor } from "../../../scripts/local/synthetic-prompt-versions.js";
import {
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
} from "../../../scripts/local/environment.js";

const fixtureFailureMessage = "Synthetic Strategy fixture failed.";

export type StrategyFixture = Readonly<{
  agentPromptModel: string;
  agentPromptProvider: string;
  agentPromptVersionId: string;
  companyBrainId: string;
  companyBrainVersionId: string;
  companyName: string;
  promptModel: string;
  promptProvider: string;
  promptVersionId: string;
  roleBrainId: string;
  roleBrainVersionId: string;
  roleId: string;
  roleTitle: string;
  strategyId: string;
}>;

export type StrategyFixtureEvidence = Readonly<{
  agentAssistantMessageCount: number;
  agentJobCount: number;
  agentJobSucceededCount: number;
  agentMemberMessageCount: number;
  agentOutboxCount: number;
  agentOutboxSucceededCount: number;
  agentProposalConfirmedCount: number;
  agentProposalCount: number;
  agentProposalNoChangeCount: number;
  agentProposalPendingCount: number;
  agentProposalRejectedCount: number;
  agentProposalStaleCount: number;
  aiRunCount: number;
  aiRunSourceCount: number;
  approvalCount: number;
  bucketSubmissionCount: number;
  criterionCount: number;
  currentStrategyVersionId: string | null;
  feedbackCount: number;
  jobCount: number;
  latestApprovedStrategyVersionId: string | null;
  outboxCount: number;
  sourceCount: number;
  versionCount: number;
}>;

export type StrategyFixtureReadinessEvidence = Readonly<{
  approvalId: string | null;
  companyBrainVersionId: string | null;
  contentChecksum: string | null;
  outcome: "ready" | StrategyReadinessFailureReason;
  payloadNonNullFieldCount: number;
  roleBrainVersionId: string | null;
  roleId: string | null;
  strategyId: string | null;
  strategyVersionId: string | null;
}>;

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
    human_edit_reason: "Synthetic browser fixture.",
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

type PromptRow = Readonly<{
  id: string;
  model_default: string;
  provider: string;
  prompt_template: string;
  schema_hash: string;
}>;

const syntheticPromptModel = "strategy-generator-fake";
const syntheticPromptProvider = "testkit";
const syntheticPromptTemplate = "Synthetic browser-only Strategy prompt.";
const syntheticAgentPromptModel = "strategy-agent-fake";
const syntheticAgentPromptProvider = "testkit";
const syntheticAgentPromptTemplate =
  "Synthetic browser-only Strategy agent prompt.";

type PromptConfiguration = Readonly<{
  capability: "strategy_agent_response" | "strategy_generation";
  model: string;
  provider: string;
  template: string;
}>;

async function ensureActiveTestPrompt(
  owner: Client,
  configuration: PromptConfiguration,
): Promise<PromptRow> {
  const schemaHash = createHash("sha256")
    .update(JSON.stringify(fakePromptOutputSchema))
    .digest("hex");
  await owner.query(
    `select pg_catalog.pg_advisory_xact_lock(
       pg_catalog.hashtext($1::text)
     )`,
    [`provena_e2e_${configuration.capability}_prompt`],
  );
  const selected = await owner.query<PromptRow>(
    `select prompt_row.id::text,
       prompt_row.provider,
       prompt_row.model_default,
       prompt_row.prompt_template,
       prompt_row.schema_hash
     from app.ai_prompt_versions as prompt_row
     where prompt_row.capability = $1::text
       and prompt_row.activated_at is not null
       and prompt_row.retired_at is null
     order by prompt_row.activated_at desc, prompt_row.id desc
     limit 1`,
    [configuration.capability],
  );
  const existing = selected.rows[0];
  if (existing !== undefined) {
    if (
      existing.provider !== configuration.provider ||
      existing.model_default !== configuration.model ||
      existing.prompt_template !== configuration.template ||
      existing.schema_hash !== schemaHash
    ) {
      throw new Error(fixtureFailureMessage);
    }
    return existing;
  }

  const promptVersionId = randomUUID();
  // Retiring cannot free a prompt's number, so a browser prompt numbered after
  // the reviewed rows would collide with the next reviewed seed migration.
  const nextVersion = await owner.query<{ version_number: number }>(
    `select (
         greatest(coalesce(pg_catalog.max(version_number), 0), $2::integer - 1)
         + 1
       )::integer as version_number
     from app.ai_prompt_versions
     where capability = $1::text`,
    [configuration.capability, syntheticPromptVersionFloor],
  );
  const versionNumber = nextVersion.rows[0]?.version_number;
  if (
    versionNumber === undefined ||
    versionNumber < syntheticPromptVersionFloor
  ) {
    throw new Error(fixtureFailureMessage);
  }
  await owner.query(
    `insert into app.ai_prompt_versions (
       id, capability, version_number, provider, model_default,
       prompt_template, output_schema_json, schema_hash, activated_at
     ) values (
       $1::uuid, $2::text, $3::integer, $4::text,
       $5::text, $6::text, $7::jsonb, $8::text,
       pg_catalog.transaction_timestamp()
     )`,
    [
      promptVersionId,
      configuration.capability,
      versionNumber,
      configuration.provider,
      configuration.model,
      configuration.template,
      JSON.stringify(fakePromptOutputSchema),
      schemaHash,
    ],
  );
  return Object.freeze({
    id: promptVersionId,
    model_default: configuration.model,
    prompt_template: configuration.template,
    provider: configuration.provider,
    schema_hash: schemaHash,
  });
}

export async function createStrategyFixture(
  member: Readonly<{ authUserId: string; memberId: string }>,
  options: Readonly<{
    prerequisite: "approved" | "unapproved";
    roleStatus?: "active" | "archived" | "draft";
    existingRoleId?: string;
  }>,
): Promise<StrategyFixture> {
  let companyBrainId: string = randomUUID();
  const companyBrainItemId = randomUUID();
  const companyBrainVersionId = randomUUID();
  let companyId: string = randomUUID();
  const roleBrainAntiPatternItemId = randomUUID();
  let roleBrainId: string = randomUUID();
  const roleBrainMustHaveItemId = randomUUID();
  const roleBrainVersionId = randomUUID();
  let roleId: string = randomUUID();
  let strategyId: string = randomUUID();
  const suffix = roleId.slice(0, 8);
  let companyName = `Strategy Company ${suffix}`;
  let roleTitle = `Strategy Role ${suffix}`;
  const owner = new Client({
    application_name: "provena_e2e_strategy_fixture",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });

  try {
    await owner.connect();
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    let existingStrategy = false;
    if (options.existingRoleId !== undefined) {
      const existing = await owner.query<{
        companyId: string;
        companyName: string;
        companyBrainId: string;
        roleId: string;
        roleTitle: string;
        roleBrainId: string;
        strategyId: string | null;
      }>(
        `select role_row.id::text as "roleId",role_row.title as "roleTitle",
           company_row.id::text as "companyId",company_row.name as "companyName",
           role_brain.id::text as "roleBrainId",company_brain.id::text as "companyBrainId",
           strategy_row.id::text as "strategyId"
         from app.roles role_row
         join app.companies company_row on company_row.id=role_row.company_id
         join app.role_brains role_brain on role_brain.role_id=role_row.id
         join app.company_brains company_brain on company_brain.company_id=company_row.id
         left join app.strategies strategy_row on strategy_row.role_id=role_row.id
         where role_row.id=$1::uuid and role_row.created_by_member_id=$2::uuid
           and role_row.status='draft' and role_brain.current_version_id is null
           and company_brain.current_version_id is null`,
        [options.existingRoleId, member.memberId],
      );
      const row = existing.rows[0];
      if (row === undefined) throw new Error(fixtureFailureMessage);
      ({
        companyId,
        companyName,
        companyBrainId,
        roleId,
        roleTitle,
        roleBrainId,
      } = row);
      if (row.strategyId !== null) {
        strategyId = row.strategyId;
        existingStrategy = true;
      }
    }
    const prompt = await ensureActiveTestPrompt(owner, {
      capability: "strategy_generation",
      model: syntheticPromptModel,
      provider: syntheticPromptProvider,
      template: syntheticPromptTemplate,
    });
    const agentPrompt = await ensureActiveTestPrompt(owner, {
      capability: "strategy_agent_response",
      model: syntheticAgentPromptModel,
      provider: syntheticAgentPromptProvider,
      template: syntheticAgentPromptTemplate,
    });
    if (options.existingRoleId === undefined) {
      await owner.query(
        `insert into app.companies (
         id, name, slug, status, time_zone, created_by_member_id
       ) values (
         $1::uuid, $2::text, $3::text, 'active', 'UTC', $4::uuid
       )`,
        [companyId, companyName, `strategy-company-${suffix}`, member.memberId],
      );
      await owner.query(
        `insert into app.roles (
         id, company_id, title, status, time_zone, created_by_member_id,
         activated_at
       ) values (
         $1::uuid, $2::uuid, $3::text, $4::app.role_status, 'UTC', $5::uuid,
         case when $4::app.role_status = 'active'::app.role_status
           then pg_catalog.transaction_timestamp()
           else null
         end
       )`,
        [
          roleId,
          companyId,
          roleTitle,
          options.roleStatus === "active" ? "active" : "draft",
          member.memberId,
        ],
      );
    }
    if (!existingStrategy)
      await owner.query(
        `insert into app.strategies (id, role_id, company_id)
       values ($1::uuid, $2::uuid, $3::uuid)`,
        [strategyId, roleId, companyId],
      );
    if (options.existingRoleId === undefined)
      await owner.query(
        `insert into app.role_brains (id, role_id)
       values ($1::uuid, $2::uuid)`,
        [roleBrainId, roleId],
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
        roleBrainVersionId,
        roleBrainId,
        JSON.stringify(roleCoverage),
        member.memberId,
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
           'Synthetic browser fixture evidence.'
         ),
         (
           $4::uuid, $2::uuid, 'anti_pattern:synthetic', 'anti_pattern',
           'Current Account Executive title.', 0, 'human_authored', $3::uuid,
           'Synthetic browser fixture evidence.'
         )`,
      [
        roleBrainMustHaveItemId,
        roleBrainVersionId,
        member.memberId,
        roleBrainAntiPatternItemId,
      ],
    );
    await owner.query(
      `update app.role_brains
       set current_version_id = $1::uuid
       where id = $2::uuid`,
      [roleBrainVersionId, roleBrainId],
    );
    if (options.prerequisite === "approved") {
      const approval = await owner.query<{ outcome: string }>(
        `select approved.outcome
         from private.approve_role_brain(
           $1::uuid, $2::uuid, $3::uuid, 0::bigint, $4::uuid, $5::uuid
         ) as approved`,
        [
          member.memberId,
          member.authUserId,
          roleId,
          roleBrainVersionId,
          randomUUID(),
        ],
      );
      if (approval.rows[0]?.outcome !== "approved") {
        throw new Error(fixtureFailureMessage);
      }
    }
    if (options.existingRoleId === undefined)
      await owner.query(
        `insert into app.company_brains (id, company_id)
       values ($1::uuid, $2::uuid)`,
        [companyBrainId, companyId],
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
        companyBrainVersionId,
        companyBrainId,
        JSON.stringify(companyCoverage),
        member.memberId,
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
      [companyBrainItemId, companyBrainVersionId, member.memberId],
    );
    await owner.query(
      `update app.company_brains
       set current_version_id = $1::uuid
       where id = $2::uuid`,
      [companyBrainVersionId, companyBrainId],
    );
    if (options.roleStatus === "archived") {
      await owner.query(
        `update app.roles
         set status = 'archived',
           archived_at = pg_catalog.transaction_timestamp()
         where id = $1::uuid`,
        [roleId],
      );
    }
    await owner.query("commit");
    return Object.freeze({
      agentPromptModel: agentPrompt.model_default,
      agentPromptProvider: agentPrompt.provider,
      agentPromptVersionId: agentPrompt.id,
      companyBrainId,
      companyBrainVersionId,
      companyName,
      promptModel: prompt.model_default,
      promptProvider: prompt.provider,
      promptVersionId: prompt.id,
      roleBrainId,
      roleBrainVersionId,
      roleId,
      roleTitle,
      strategyId,
    });
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new Error(fixtureFailureMessage, { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }
}

export async function readStrategyFixtureEvidence(
  fixture: Pick<StrategyFixture, "roleId" | "strategyId">,
): Promise<StrategyFixtureEvidence> {
  const owner = new Client({
    application_name: "provena_e2e_strategy_evidence",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await owner.connect();
    await owner.query("begin transaction read only");
    await owner.query("set local role provena_migrator");
    const result = await owner.query<StrategyFixtureEvidence>(
      `select
         (
           select pg_catalog.count(*)::integer
           from app.job_runs as job_row
           where job_row.job_type = 'respond-to-strategy-message-v1'
             and job_row.subject_type = 'strategy'
             and job_row.subject_id = $1::uuid
         ) as "agentJobCount",
         (
           select pg_catalog.count(*)::integer
           from app.job_runs as job_row
           where job_row.job_type = 'respond-to-strategy-message-v1'
             and job_row.subject_type = 'strategy'
             and job_row.subject_id = $1::uuid
             and job_row.status = 'succeeded'::app.work_status
         ) as "agentJobSucceededCount",
         (
           select pg_catalog.count(*)::integer
           from app.outbox_events as event_row
           where event_row.aggregate_type = 'strategy'
             and event_row.aggregate_id = $1::uuid
             and event_row.event_type =
               'provena/strategy-agent.respond.requested.v1'
         ) as "agentOutboxCount",
         (
           select pg_catalog.count(*)::integer
           from app.outbox_events as event_row
           where event_row.aggregate_type = 'strategy'
             and event_row.aggregate_id = $1::uuid
             and event_row.event_type =
               'provena/strategy-agent.respond.requested.v1'
             and event_row.status = 'succeeded'::app.work_status
         ) as "agentOutboxSucceededCount",
         (
           select pg_catalog.count(*)::integer
           from app.strategy_messages as message_row
           where message_row.strategy_id = $1::uuid
             and message_row.message_role = 'member'
         ) as "agentMemberMessageCount",
         (
           select pg_catalog.count(*)::integer
           from app.strategy_messages as message_row
           where message_row.strategy_id = $1::uuid
             and message_row.message_role = 'assistant'
         ) as "agentAssistantMessageCount",
         (
           select pg_catalog.count(*)::integer
           from app.strategy_change_proposals as proposal_row
           where proposal_row.strategy_id = $1::uuid
         ) as "agentProposalCount",
         (
           select pg_catalog.count(*)::integer
           from app.strategy_change_proposals as proposal_row
           where proposal_row.strategy_id = $1::uuid
             and proposal_row.status = 'confirmed'
         ) as "agentProposalConfirmedCount",
         (
           select pg_catalog.count(*)::integer
           from app.strategy_change_proposals as proposal_row
           where proposal_row.strategy_id = $1::uuid
             and proposal_row.status = 'no_change'
         ) as "agentProposalNoChangeCount",
         (
           select pg_catalog.count(*)::integer
           from app.strategy_change_proposals as proposal_row
           where proposal_row.strategy_id = $1::uuid
             and proposal_row.status = 'pending'
         ) as "agentProposalPendingCount",
         (
           select pg_catalog.count(*)::integer
           from app.strategy_change_proposals as proposal_row
           where proposal_row.strategy_id = $1::uuid
             and proposal_row.status = 'rejected'
         ) as "agentProposalRejectedCount",
         (
           select pg_catalog.count(*)::integer
           from app.strategy_change_proposals as proposal_row
           where proposal_row.strategy_id = $1::uuid
             and proposal_row.status = 'stale'
         ) as "agentProposalStaleCount",
         (
           select pg_catalog.count(*)::integer
           from app.job_runs as job_row
           where job_row.job_type = 'generate-strategy-v1'
             and job_row.subject_id = $1::uuid
         ) as "jobCount",
         (
           select pg_catalog.count(*)::integer
           from app.outbox_events as event_row
           where event_row.aggregate_type = 'strategy'
             and event_row.aggregate_id = $1::uuid
             and event_row.event_type =
               'provena/strategy.generate.requested.v1'
         ) as "outboxCount",
         (
           select pg_catalog.count(*)::integer
           from app.strategy_versions as version_row
           where version_row.strategy_id = $1::uuid
         ) as "versionCount",
         (
           select strategy_row.current_version_id::text
           from app.strategies as strategy_row
           where strategy_row.id = $1::uuid
         ) as "currentStrategyVersionId",
         (
           select strategy_row.latest_approved_version_id::text
           from app.strategies as strategy_row
           where strategy_row.id = $1::uuid
         ) as "latestApprovedStrategyVersionId",
         (
           select pg_catalog.count(*)::integer
           from app.strategy_criteria as criterion_row
           join app.strategy_versions as version_row
             on version_row.id = criterion_row.strategy_version_id
           where version_row.strategy_id = $1::uuid
         ) as "criterionCount",
         (
           select pg_catalog.count(*)::integer
           from app.strategy_content_sources as source_row
           join app.strategy_versions as version_row
             on version_row.id = source_row.strategy_version_id
           where version_row.strategy_id = $1::uuid
         ) as "sourceCount",
         (
           select pg_catalog.count(*)::integer
           from app.ai_runs as run_row
           join app.strategy_generation_jobs as detail_row
             on detail_row.job_run_id = run_row.job_run_id
           where detail_row.strategy_id = $1::uuid
         ) as "aiRunCount",
         (
           select pg_catalog.count(*)::integer
           from app.ai_run_sources as source_row
           join app.ai_runs as run_row on run_row.id = source_row.ai_run_id
           join app.strategy_generation_jobs as detail_row
             on detail_row.job_run_id = run_row.job_run_id
           where detail_row.strategy_id = $1::uuid
         ) as "aiRunSourceCount",
         (
           select coalesce(
             pg_catalog.sum(bucket_row.submission_count), 0
           )::integer
           from app.strategy_ai_submission_buckets as bucket_row
           where bucket_row.role_id = $2::uuid
         ) as "bucketSubmissionCount",
         (
           select pg_catalog.count(*)::integer
           from app.strategy_approvals as approval_row
           join app.strategy_versions as version_row
             on version_row.id = approval_row.strategy_version_id
           where version_row.strategy_id = $1::uuid
         ) as "approvalCount",
         (
           select pg_catalog.count(*)::integer
           from app.feedback_events as feedback_row
           where feedback_row.role_id = $2::uuid
         ) as "feedbackCount"`,
      [fixture.strategyId, fixture.roleId],
    );
    await owner.query("commit");
    const evidence = result.rows[0];
    if (result.rows.length !== 1 || evidence === undefined) {
      throw new Error(fixtureFailureMessage);
    }
    return Object.freeze(evidence);
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new Error(fixtureFailureMessage, { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }
}

const readinessOutcomes = new Set<string>([
  "ready",
  ...strategyReadinessFailureReasons,
]);
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const checksumPattern = /^[0-9a-f]{64}$/u;

function optionalUuid(value: unknown): string | null | undefined {
  return value === null
    ? null
    : typeof value === "string" && uuidPattern.test(value)
      ? value
      : undefined;
}

/** Read the worker-only handoff while retaining only bounded leak evidence. */
export async function readStrategyFixtureReadiness(
  fixture: Pick<StrategyFixture, "roleId">,
): Promise<StrategyFixtureReadinessEvidence> {
  const worker = new Client({
    application_name: "provena_e2e_strategy_readiness",
    connectionString: localWorkerDatabaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await worker.connect();
    await worker.query("begin transaction read only");
    const result = await worker.query<{
      approvalId: string | null;
      companyBrainVersionId: string | null;
      contentChecksum: string | null;
      outcome: string;
      payloadNonNullFieldCount: number;
      roleBrainVersionId: string | null;
      roleId: string | null;
      strategyId: string | null;
      strategyVersionId: string | null;
    }>(
      `select loaded.outcome,
         loaded.role_id::text as "roleId",
         loaded.strategy_id::text as "strategyId",
         loaded.strategy_version_id::text as "strategyVersionId",
         loaded.content_checksum as "contentChecksum",
         loaded.role_brain_version_id::text as "roleBrainVersionId",
         loaded.company_brain_version_id::text as "companyBrainVersionId",
         loaded.approval_id::text as "approvalId",
         (
           (loaded.role_id is not null)::integer
           + (loaded.company_id is not null)::integer
           + (loaded.strategy_id is not null)::integer
           + (loaded.strategy_version_id is not null)::integer
           + (loaded.strategy_root_lock_version is not null)::integer
           + (loaded.content_checksum is not null)::integer
           + (loaded.grounding_checksum is not null)::integer
           + (loaded.filters_schema_version is not null)::integer
           + (loaded.criteria_schema_version is not null)::integer
           + (loaded.filters_json is not null)::integer
           + (loaded.criteria_json is not null)::integer
           + (loaded.grounding_json is not null)::integer
           + (loaded.mapping_contract_id is not null)::integer
           + (loaded.role_brain_version_id is not null)::integer
           + (loaded.company_brain_version_id is not null)::integer
           + (loaded.approval_id is not null)::integer
           + (loaded.approved_at is not null)::integer
         )::integer as "payloadNonNullFieldCount"
       from private.load_approved_strategy_for_sourcing($1::uuid) as loaded`,
      [fixture.roleId],
    );
    await worker.query("commit");
    const row = result.rows[0];
    const roleId = optionalUuid(row?.roleId);
    const strategyId = optionalUuid(row?.strategyId);
    const strategyVersionId = optionalUuid(row?.strategyVersionId);
    const roleBrainVersionId = optionalUuid(row?.roleBrainVersionId);
    const companyBrainVersionId = optionalUuid(row?.companyBrainVersionId);
    const approvalId = optionalUuid(row?.approvalId);
    if (
      result.rows.length !== 1 ||
      row === undefined ||
      !readinessOutcomes.has(row.outcome) ||
      !Number.isSafeInteger(row.payloadNonNullFieldCount) ||
      row.payloadNonNullFieldCount < 0 ||
      row.payloadNonNullFieldCount > 17 ||
      roleId === undefined ||
      strategyId === undefined ||
      strategyVersionId === undefined ||
      roleBrainVersionId === undefined ||
      companyBrainVersionId === undefined ||
      approvalId === undefined ||
      !(
        row.contentChecksum === null ||
        (typeof row.contentChecksum === "string" &&
          checksumPattern.test(row.contentChecksum))
      ) ||
      (row.outcome === "ready"
        ? row.payloadNonNullFieldCount !== 17 ||
          roleId === null ||
          strategyId === null ||
          strategyVersionId === null ||
          roleBrainVersionId === null ||
          companyBrainVersionId === null ||
          approvalId === null ||
          row.contentChecksum === null
        : row.payloadNonNullFieldCount !== 0 ||
          roleId !== null ||
          strategyId !== null ||
          strategyVersionId !== null ||
          roleBrainVersionId !== null ||
          companyBrainVersionId !== null ||
          approvalId !== null ||
          row.contentChecksum !== null)
    ) {
      throw new Error(fixtureFailureMessage);
    }
    return Object.freeze({
      approvalId,
      companyBrainVersionId,
      contentChecksum: row.contentChecksum,
      outcome: row.outcome as "ready" | StrategyReadinessFailureReason,
      payloadNonNullFieldCount: row.payloadNonNullFieldCount,
      roleBrainVersionId,
      roleId,
      strategyId,
      strategyVersionId,
    });
  } catch (error) {
    await worker.query("rollback").catch(() => undefined);
    throw new Error(fixtureFailureMessage, { cause: error });
  } finally {
    await worker.end().catch(() => undefined);
  }
}

/** Advance and approve the Role Brain through its protected review commands. */
export async function advanceStrategyFixtureRoleBrain(
  fixture: Pick<StrategyFixture, "roleBrainId" | "roleId">,
  member: Readonly<{ authUserId: string; memberId: string }>,
): Promise<string> {
  let web: Client | undefined;
  const owner = new Client({
    application_name: "provena_e2e_strategy_advance_role_brain",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await owner.connect();
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    const current = await owner.query<{
      antiPatternItemId: string;
      currentVersionId: string;
      latestApprovedVersionId: string;
      lockVersion: string;
      mustHaveItemId: string;
    }>(
      `select brain_row.current_version_id::text as "currentVersionId",
         brain_row.latest_approved_version_id::text as "latestApprovedVersionId",
         brain_row.lock_version::text as "lockVersion",
         (
           select item_row.id::text
           from app.role_brain_items as item_row
           where item_row.role_brain_version_id = brain_row.current_version_id
             and item_row.stable_key = 'must_have:synthetic'
         ) as "mustHaveItemId",
         (
           select item_row.id::text
           from app.role_brain_items as item_row
           where item_row.role_brain_version_id = brain_row.current_version_id
             and item_row.stable_key = 'anti_pattern:synthetic'
         ) as "antiPatternItemId"
       from app.role_brains as brain_row
       where brain_row.id = $1::uuid
         and brain_row.role_id = $2::uuid`,
      [fixture.roleBrainId, fixture.roleId],
    );
    const base = current.rows[0];
    const lockVersion = Number(base?.lockVersion);
    if (
      current.rows.length !== 1 ||
      base === undefined ||
      !uuidPattern.test(base.currentVersionId) ||
      base.latestApprovedVersionId !== base.currentVersionId ||
      !uuidPattern.test(base.mustHaveItemId) ||
      !uuidPattern.test(base.antiPatternItemId) ||
      !Number.isSafeInteger(lockVersion) ||
      lockVersion < 0
    ) {
      throw new Error(fixtureFailureMessage);
    }
    const emptySection = (section: string) =>
      Object.freeze({
        coverage: "not_covered",
        items: Object.freeze([]),
        section,
      });
    const snapshot = Object.freeze([
      Object.freeze({
        coverage: "covered",
        items: Object.freeze([
          Object.freeze({
            displayText:
              "Built outbound pipeline systems with reviewed forecast discipline.",
            evidenceExemptionReason: "Synthetic browser fixture evidence.",
            evidenceLineIds: Object.freeze([]),
            sourceItemId: base.mustHaveItemId,
          }),
        ]),
        section: "must_have",
      }),
      emptySection("nice_to_have"),
      Object.freeze({
        coverage: "covered",
        items: Object.freeze([
          Object.freeze({
            displayText: "Current Account Executive title.",
            evidenceExemptionReason: "Synthetic browser fixture evidence.",
            evidenceLineIds: Object.freeze([]),
            sourceItemId: base.antiPatternItemId,
          }),
        ]),
        section: "anti_pattern",
      }),
      emptySection("target_company"),
      emptySection("target_background"),
      emptySection("salary_band"),
      emptySection("location_rule"),
      emptySection("seniority"),
      emptySection("selling_point"),
    ]);
    await owner.query("commit");
    web = new Client({
      application_name: "provena_e2e_strategy_advance_role_brain_web",
      connectionString: localWebDatabaseUrl,
      connectionTimeoutMillis: 10_000,
      query_timeout: 10_000,
    });
    await web.connect();
    await web.query("begin");
    const edited = await web.query<{
      outcome: string;
      version_id: string | null;
    }>(
      `select edited.outcome, edited.version_id::text
       from private.edit_role_brain(
         $1::uuid, $2::uuid, $3::uuid, $4::bigint, $5::uuid,
         $6::jsonb, $7::uuid, $8::uuid
       ) as edited`,
      [
        member.memberId,
        member.authUserId,
        fixture.roleId,
        lockVersion,
        base.currentVersionId,
        JSON.stringify(snapshot),
        randomUUID(),
        randomUUID(),
      ],
    );
    const versionId = edited.rows[0]?.version_id;
    if (
      edited.rows.length !== 1 ||
      edited.rows[0]?.outcome !== "created" ||
      versionId === null ||
      versionId === undefined ||
      !uuidPattern.test(versionId)
    ) {
      throw new Error(fixtureFailureMessage);
    }
    const approved = await web.query<{ outcome: string }>(
      `select approved.outcome
       from private.approve_role_brain(
         $1::uuid, $2::uuid, $3::uuid, $4::bigint, $5::uuid, $6::uuid
       ) as approved`,
      [
        member.memberId,
        member.authUserId,
        fixture.roleId,
        lockVersion + 1,
        versionId,
        randomUUID(),
      ],
    );
    if (
      approved.rows.length !== 1 ||
      approved.rows[0]?.outcome !== "approved"
    ) {
      throw new Error(fixtureFailureMessage);
    }
    await web.query("commit");
    return versionId;
  } catch (error) {
    if (web !== undefined) {
      await web.query("rollback").catch(() => undefined);
    }
    await owner.query("rollback").catch(() => undefined);
    throw new Error(fixtureFailureMessage, { cause: error });
  } finally {
    if (web !== undefined) await web.end().catch(() => undefined);
    await owner.end().catch(() => undefined);
  }
}

/**
 * Supersede the active browser-owned generation prompt with an identical,
 * newer row, as activating a reviewed prompt version does. Later fixtures
 * accept the newer row because its configuration is unchanged.
 */
export async function activateNewerStrategyFixturePrompt(): Promise<string> {
  const schemaHash = createHash("sha256")
    .update(JSON.stringify(fakePromptOutputSchema))
    .digest("hex");
  const promptVersionId = randomUUID();
  const owner = new Client({
    application_name: "provena_e2e_strategy_prompt_rotation",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await owner.connect();
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `select pg_catalog.pg_advisory_xact_lock(
         pg_catalog.hashtext($1::text)
       )`,
      ["provena_e2e_strategy_generation_prompt"],
    );
    const retired = await owner.query(
      `update app.ai_prompt_versions as prompt_row
       set retired_at = pg_catalog.transaction_timestamp()
       where prompt_row.capability = 'strategy_generation'
         and prompt_row.provider = $1::text
         and prompt_row.model_default = $2::text
         and prompt_row.prompt_template = $3::text
         and prompt_row.schema_hash = $4::text
         and prompt_row.activated_at is not null
         and prompt_row.retired_at is null`,
      [
        syntheticPromptProvider,
        syntheticPromptModel,
        syntheticPromptTemplate,
        schemaHash,
      ],
    );
    if (retired.rowCount !== 1) throw new Error(fixtureFailureMessage);
    await owner.query(
      `insert into app.ai_prompt_versions (
         id, capability, version_number, provider, model_default,
         prompt_template, output_schema_json, schema_hash, activated_at
       )
       select $1::uuid, 'strategy_generation',
         (
           greatest(
             coalesce(pg_catalog.max(prompt_row.version_number), 0),
             $7::integer - 1
           ) + 1
         )::integer,
         $2::text, $3::text, $4::text, $5::jsonb, $6::text,
         pg_catalog.transaction_timestamp()
       from app.ai_prompt_versions as prompt_row
       where prompt_row.capability = 'strategy_generation'`,
      [
        promptVersionId,
        syntheticPromptProvider,
        syntheticPromptModel,
        syntheticPromptTemplate,
        JSON.stringify(fakePromptOutputSchema),
        schemaHash,
        syntheticPromptVersionFloor,
      ],
    );
    await owner.query("commit");
    return promptVersionId;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new Error(fixtureFailureMessage, { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }
}

/** Retire only browser-owned prompts so later local lanes see no active fake. */
export async function retireStrategyFixturePrompt(): Promise<void> {
  const schemaHash = createHash("sha256")
    .update(JSON.stringify(fakePromptOutputSchema))
    .digest("hex");
  const owner = new Client({
    application_name: "provena_e2e_strategy_prompt_cleanup",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await owner.connect();
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `update app.ai_prompt_versions as prompt_row
       set retired_at = pg_catalog.transaction_timestamp()
       where (
         (
           prompt_row.capability = 'strategy_generation'
           and prompt_row.provider = $1::text
           and prompt_row.model_default = $2::text
           and prompt_row.prompt_template = $3::text
         ) or (
           prompt_row.capability = 'strategy_agent_response'
           and prompt_row.provider = $4::text
           and prompt_row.model_default = $5::text
           and prompt_row.prompt_template = $6::text
         )
       )
         and prompt_row.schema_hash = $7::text
         and prompt_row.activated_at is not null
         and prompt_row.retired_at is null`,
      [
        syntheticPromptProvider,
        syntheticPromptModel,
        syntheticPromptTemplate,
        syntheticAgentPromptProvider,
        syntheticAgentPromptModel,
        syntheticAgentPromptTemplate,
        schemaHash,
      ],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new Error(fixtureFailureMessage, { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }
}
