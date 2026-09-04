import { createHash, randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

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
  aiRunCount: number;
  aiRunSourceCount: number;
  approvalCount: number;
  bucketSubmissionCount: number;
  criterionCount: number;
  feedbackCount: number;
  jobCount: number;
  outboxCount: number;
  sourceCount: number;
  versionCount: number;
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
  const nextVersion = await owner.query<{ version_number: number }>(
    `select (coalesce(pg_catalog.max(version_number), 0) + 1)::integer
       as version_number
     from app.ai_prompt_versions
     where capability = $1::text`,
    [configuration.capability],
  );
  const versionNumber = nextVersion.rows[0]?.version_number;
  if (versionNumber === undefined || versionNumber < 1) {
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
  }>,
): Promise<StrategyFixture> {
  const companyBrainId = randomUUID();
  const companyBrainItemId = randomUUID();
  const companyBrainVersionId = randomUUID();
  const companyId = randomUUID();
  const roleBrainAntiPatternItemId = randomUUID();
  const roleBrainId = randomUUID();
  const roleBrainMustHaveItemId = randomUUID();
  const roleBrainVersionId = randomUUID();
  const roleId = randomUUID();
  const strategyId = randomUUID();
  const suffix = roleId.slice(0, 8);
  const companyName = `Strategy Company ${suffix}`;
  const roleTitle = `Strategy Role ${suffix}`;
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
    await owner.query(
      `insert into app.strategies (id, role_id, company_id)
       values ($1::uuid, $2::uuid, $3::uuid)`,
      [strategyId, roleId, companyId],
    );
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
