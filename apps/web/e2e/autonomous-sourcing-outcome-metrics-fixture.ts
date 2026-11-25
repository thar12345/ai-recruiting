// Fixtures for the cost and outcome sections of the Metrics pages. Engine cycles and
// Members' decisions come from autonomous-sourcing-metrics-fixture.ts; what is added here
// has no SQL producer a browser test can call at a chosen time (a search that was paid for,
// a chat search run with its approvals, a candidacy that was sent to and replied), so it is
// written as the migrator, the way supabase/tests/354_autonomous_sourcing_outcome_metrics.test.sql
// writes it.
//
// Two Roles of the metrics fixture are used, and each is new per call:
//   ratesRole: seven engine approvals and a reported search that cost 70000 micro-dollars for each
//     cent of the cost per approved candidate, a number no earlier search of the database used;
//     a company check of 70000 outside the cycle, one more cent per approved candidate; a chat
//     search run on Exa that cost 50000 with a judge attempt of 10000 and two approvals; a legacy
//     chat turn whose AI cost is 94000 and whose stored cost is 1000; twelve
//     sourcing candidacies of which ten were sent to and four replied (two interested, one by
//     the classifier and one by a Member, one not interested, one with no label); and three
//     autonomously sourced candidacies, one of which replied.
//   fewRole: two engine approvals and a search of 40000 whose cost the provider did not report, so
//     its cost per approved candidate is unknown; two chat search runs, both on Crustdata, so
//     the chat side is not comparable; nine sourcing candidacies, all sent to, two replied.
//
// Local and CI databases are rebuilt by `pnpm local:setup`, so history is never removed.

import { randomInt, randomUUID } from "node:crypto";

import type { Client } from "pg";

import { withMigrator } from "./autonomous-sourcing-fixture";
import {
  createAutonomousSourcingMetricsFixture,
  type AutonomousSourcingMetricsFixture,
} from "./autonomous-sourcing-metrics-fixture";
import type { AutonomousSourcingReviewRole } from "./autonomous-sourcing-review-fixture";

export type AutonomousSourcingOutcomeMetricsFixture =
  AutonomousSourcingMetricsFixture &
    Readonly<{
      /**
       * The engine's cost per approved candidate on ratesRole in whole cents: its seven approvals
       * share a search that cost seven times that many cents. No search of the database cost the
       * same when it was chosen, so the Role's row across Roles is found by the figure however the
       * Beta home lists the Roles: the table names a Role the home does not list "Role not listed".
       */
      ratesPerApprovedCents: number;
    }>;

type Origin = "sourcing" | "autonomous_sourcing";

type ChatContext = Readonly<{
  roleBrainVersionId: string;
  strategyId: string;
  strategyVersionId: string;
}>;

/** A search of the Role's cycle that was paid for, with the cost the provider did or did not report. */
async function paySearch(
  owner: Client,
  roleId: string,
  costMicroUsd: number,
  reported: boolean,
): Promise<void> {
  await owner.query(
    `update app.autonomous_sourcing_searches
        set status = 'persisted', cost_micro_usd = $2::bigint, cost_reported = $3::boolean,
            query_text = 'Staff Engineer London', num_results = 5,
            dispatched_at = pg_catalog.now(), settled_at = pg_catalog.now(),
            returned_count = 3,
            drop_counts_json = '{"quarantined": 0, "employer": 0, "title": 0, "location": 0, "experience": 0, "tenure": 0, "suppressed": 0, "pipeline": 0, "duplicate": 0, "identityConflict": 0, "redactedProfile": 0}'::jsonb
      where role_id = $1::uuid`,
    [roleId, costMicroUsd, reported],
  );
  await owner.query(
    `update app.autonomous_sourcing_cycles set cost_micro_usd = $2::bigint
      where role_id = $1::uuid`,
    [roleId, costMicroUsd],
  );
}

/** A Member's company check outside any cycle, on the Role's one target company. */
async function companyCheck(
  owner: Client,
  roleId: string,
  costMicroUsd: number,
): Promise<void> {
  await owner.query(
    `insert into app.autonomous_sourcing_company_lookups (
       role_id, cycle_id, target_company_id, query_text, status, cost_micro_usd,
       cost_reported, settled_at
     ) select $1::uuid, null, target_row.id, 'Outcome company check', 'resolved',
         $2::bigint, true, pg_catalog.now()
         from app.autonomous_sourcing_target_companies as target_row
        where target_row.role_id = $1::uuid
        limit 1`,
    [roleId, costMicroUsd],
  );
}

async function createChatContext(
  owner: Client,
  memberId: string,
  roleId: string,
): Promise<ChatContext> {
  const strategyId = randomUUID();
  const strategyVersionId = randomUUID();
  const brain = await owner.query<{ versionId: string }>(
    `select latest_approved_version_id as "versionId"
       from app.role_brains where role_id = $1::uuid`,
    [roleId],
  );
  const roleBrainVersionId = brain.rows[0]?.versionId;
  if (roleBrainVersionId === undefined)
    throw new Error("The Role has no Brain");
  await owner.query(
    `insert into app.strategies (id, role_id, thread_number, title)
       values ($1::uuid, $2::uuid, 1, 'Outcome chat')`,
    [strategyId, roleId],
  );
  await owner.query(
    `insert into app.strategy_versions (
       id, strategy_id, version_number, source, role_brain_version_id, filters_json,
       filters_display_text, criteria_display_text, change_reason, created_by_member_id
     ) values ($1::uuid, $2::uuid, 1, 'human_edit'::app.strategy_version_source, $3::uuid,
       '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb, 'No filters',
       'No ranking criteria', 'Synthetic outcome fixture.', $4::uuid)`,
    [strategyVersionId, strategyId, roleBrainVersionId, memberId],
  );
  return Object.freeze({ roleBrainVersionId, strategyId, strategyVersionId });
}

async function insertJob(owner: Client): Promise<string> {
  const jobId = randomUUID();
  await owner.query(
    `insert into app.job_runs (
       id, job_type, workload_lane, subject_type, subject_id, status, attempt_number,
       idempotency_key, input_json, correlation_id, completed_at
     ) values ($1::uuid, 'outcome-fixture-v1', 'bulk', 'outcome_fixture', $2::uuid,
       'succeeded'::app.work_status, 1, $3::text, '{}'::jsonb, $4::uuid, pg_catalog.now())`,
    [jobId, randomUUID(), `outcome-job-${jobId}`, randomUUID()],
  );
  return jobId;
}

type AiStatus = "calculated" | "unknown";

/** An AI run as the doors store one: calculated with a cost, or unknown. */
async function insertAiRun(
  owner: Client,
  capability: string,
  key: string,
  status: AiStatus,
  costMicroUsd: number | null,
): Promise<string> {
  const runId = randomUUID();
  await owner.query(
    `insert into app.ai_runs (
       id, capability, prompt_version_id, provider, model, status, idempotency_key,
       input_manifest_json, started_at, completed_at, cost_calculation_status,
       cost_micro_usd, cost_minor
     ) select $1::uuid, $2::text, prompt_row.id, 'openai', 'fixture-model',
         case when $4::text = 'unknown' then 'failed'::app.work_status
           else 'succeeded'::app.work_status end,
         $3::text, '{"schemaVersion": 1}'::jsonb, pg_catalog.now(), pg_catalog.now(),
         $4::text, $5::bigint, case when $4::text = 'calculated'
           then pg_catalog.ceil($5::numeric / 10000)::bigint else 0 end
         from app.ai_prompt_versions as prompt_row
        where prompt_row.capability = $2::text
        order by prompt_row.created_at limit 1`,
    [runId, capability, key, status, costMicroUsd],
  );
  return runId;
}

async function insertRun(
  owner: Client,
  memberId: string,
  roleId: string,
  context: ChatContext,
  input: Readonly<{
    costMicroUsd: number;
    minutesAgo: number;
    number: number;
    source: "exa_search" | "crust_search";
  }>,
): Promise<string> {
  const runId = randomUUID();
  const jobId = await insertJob(owner);
  await owner.query(
    `insert into app.sourcing_runs (
       id, role_id, strategy_id, run_number, source, strategy_version_id,
       role_brain_version_id, requested_batch_size, status, requested_by_member_id,
       job_run_id, correlation_id, completed_at, created_at, cost_micro_usd,
       cost_cap_micro_usd, query_variant_cap
     ) values ($1::uuid, $2::uuid, $3::uuid, $4::integer, $5::app.run_source, $6::uuid,
       $7::uuid, 100, 'completed'::app.run_status, $8::uuid, $9::uuid, $10::uuid,
       pg_catalog.now() - pg_catalog.make_interval(mins => $11::integer - 1),
       pg_catalog.now() - pg_catalog.make_interval(mins => $11::integer),
       $12::bigint, case when $5::text = 'exa_search' then 1000000 end,
       case when $5::text = 'exa_search' then 5 end)`,
    [
      runId,
      roleId,
      context.strategyId,
      input.number,
      input.source,
      context.strategyVersionId,
      context.roleBrainVersionId,
      memberId,
      jobId,
      randomUUID(),
      input.minutesAgo,
      input.costMicroUsd,
    ],
  );
  return runId;
}

/** A judge batch of one attempt whose AI run settled at the cost. */
async function judgeRun(
  owner: Client,
  runId: string,
  costMicroUsd: number,
): Promise<void> {
  const jobId = await insertJob(owner);
  await insertAiRun(
    owner,
    "sourcing_profile_judgement",
    `${jobId}:0:1`,
    "calculated",
    costMicroUsd,
  );
  await owner.query(
    `insert into app.sourcing_judgement_batches (
       evaluation_job_id, batch_index, run_id, original_result_ids, status, attempt_count
     ) values ($1::uuid, 0, $2::uuid, array[$3::uuid], 'settled', 1)`,
    [jobId, runId, randomUUID()],
  );
}

/** A person found by a run, with a candidacy and a result, approved by a Member a few minutes ago. */
async function chatApproval(
  owner: Client,
  memberId: string,
  roleId: string,
  context: ChatContext,
  runId: string,
  rank: number,
): Promise<void> {
  const personId = randomUUID();
  const snapshotId = randomUUID();
  const resultId = randomUUID();
  await owner.query(
    `insert into app.people (id, full_name) values ($1::uuid, $2::text)`,
    [personId, `Outcome Chat ${personId.slice(0, 8)}`],
  );
  await owner.query(
    `insert into app.person_profile_snapshots (
       id, person_id, profile_schema_version, full_name, current_headline, current_title,
       current_company_name, profile_json, content_checksum, observed_at
     ) values ($1::uuid, $2::uuid, 5, 'Outcome Chat', null, null, null,
       '{"schemaVersion": 5, "profileText": "Chat profile."}'::jsonb, $3::text,
       pg_catalog.now())`,
    [snapshotId, personId, `outcome-chat-${snapshotId}`],
  );
  const opened = await owner.query<{ candidacyId: string }>(
    `select opened.candidacy_id as "candidacyId"
       from private.open_candidacy(
         $1::uuid, $2::uuid, 'system'::app.actor_kind, null, null, null, null,
         'outcome-fixture', null, pg_catalog.now(), null, null) as opened`,
    [roleId, personId],
  );
  const candidacyId = opened.rows[0]?.candidacyId;
  if (candidacyId === undefined) throw new Error("No candidacy was opened");
  await owner.query(
    `insert into app.sourcing_run_results (
       id, sourcing_run_id, role_id, strategy_version_id, person_id, candidacy_id,
       profile_snapshot_id, provider_rank, is_net_new, eligibility, signal_scores_json,
       match_rank
     ) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7::uuid,
       $8::integer, true, 'eligible', '{}'::jsonb, $8::integer)`,
    [
      resultId,
      runId,
      roleId,
      context.strategyVersionId,
      personId,
      candidacyId,
      snapshotId,
      rank,
    ],
  );
  await owner.query(
    `insert into app.review_actions (
       id, sourcing_run_result_id, candidacy_id, action, actor_member_id, occurred_at
     ) values ($1::uuid, $2::uuid, $3::uuid, 'approve', $4::uuid, pg_catalog.now())`,
    [randomUUID(), resultId, candidacyId, memberId],
  );
}

/** A legacy sourcing chat turn of the Role with an AI cost and a stored cost of lookups. */
async function legacyTurn(
  owner: Client,
  memberId: string,
  roleId: string,
  companyId: string,
  context: ChatContext,
  aiCostMicroUsd: number,
  storedCostMicroUsd: number,
): Promise<void> {
  const turnId = randomUUID();
  const aiRunId = await insertAiRun(
    owner,
    "sourcing_chat_turn",
    `legacy-turn-${turnId}`,
    "calculated",
    aiCostMicroUsd,
  );
  await owner.query(
    `insert into app.sourcing_chat_turns (
       id, role_id, company_id, strategy_id, member_message, agent_reply, status,
       progress_label, ai_run_id, job_run_id, role_brain_version_id, correlation_id,
       created_by_member_id, completed_at, cost_micro_usd
     ) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Find senior engineers.', 'Done.',
       'succeeded', 'answering', $5::uuid, $6::uuid, $7::uuid, $8::uuid, $9::uuid,
       pg_catalog.now(), $10::bigint)`,
    [
      turnId,
      roleId,
      companyId,
      context.strategyId,
      aiRunId,
      await insertJob(owner),
      context.roleBrainVersionId,
      randomUUID(),
      memberId,
      storedCostMicroUsd,
    ],
  );
}

type Campaign = Readonly<{
  batchId: string;
  campaignId: string;
  versionId: string;
}>;

async function createCampaign(
  owner: Client,
  memberId: string,
  companyId: string,
  roleId: string,
): Promise<Campaign> {
  const campaignId = randomUUID();
  const versionId = randomUUID();
  const batchId = randomUUID();
  await owner.query(
    `insert into app.campaigns (id, company_id, role_id, created_by_member_id)
       values ($1::uuid, $2::uuid, $3::uuid, $4::uuid)`,
    [campaignId, companyId, roleId, memberId],
  );
  await owner.query(
    `insert into app.campaign_versions (
       id, campaign_id, company_id, version_number, schema_version, created_by_member_id,
       origin, content_hash
     ) values ($1::uuid, $2::uuid, $3::uuid, 1, 1, $4::uuid, 'cpl_edited',
       pg_catalog.repeat('c', 64))`,
    [versionId, campaignId, companyId, memberId],
  );
  await owner.query(
    `update app.campaigns set current_version_id = $2::uuid where id = $1::uuid`,
    [campaignId, versionId],
  );
  await owner.query(
    `insert into app.campaign_publication_batches (
       id, campaign_id, campaign_version_id, published_by_member_id, idempotency_key,
       confirmed_at, request_hash
     ) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text,
       pg_catalog.now() - interval '3 days', pg_catalog.repeat('b', 64))`,
    [batchId, campaignId, versionId, memberId, `outcome-batch-${batchId}`],
  );
  return Object.freeze({ batchId, campaignId, versionId });
}

type Reply = Readonly<{
  label: "interested" | "not_interested" | null;
  source: "ai" | "member" | null;
}>;

/**
 * A candidacy of the Role of an origin, approved two days ago. A sent one has a first send
 * a day and a half ago, and a replied one a reply a day ago with the label given.
 */
async function outcomeCandidate(
  owner: Client,
  memberId: string,
  companyId: string,
  roleId: string,
  campaign: Campaign,
  providerConnectionId: string,
  input: Readonly<{ origin: Origin; reply?: Reply; sent: boolean }>,
): Promise<void> {
  const personId = randomUUID();
  const membershipId = randomUUID();
  await owner.query(
    `insert into app.people (id, full_name) values ($1::uuid, $2::text)`,
    [personId, `Outcome Candidate ${personId.slice(0, 8)}`],
  );
  const opened = await owner.query<{ candidacyId: string }>(
    `select opened.candidacy_id as "candidacyId"
       from private.open_candidacy(
         $1::uuid, $2::uuid, 'system'::app.actor_kind, null, null, null, null,
         'outcome-fixture', null, pg_catalog.now() - interval '50 hours', null, null) as opened`,
    [roleId, personId],
  );
  const candidacyId = opened.rows[0]?.candidacyId;
  if (candidacyId === undefined) throw new Error("No candidacy was opened");
  await owner.query(
    `update app.candidacies set origin = $2::text where id = $1::uuid`,
    [candidacyId, input.origin],
  );
  const move = (
    state: string,
    sourceType: string,
    sourceId: string | null,
    hoursAgo: number,
  ) =>
    owner.query(
      `select private.transition_candidate(
         $1::uuid, $2::app.candidate_pipeline_state, 'member'::app.actor_kind, $3::uuid,
         null, null, null, $4::text, $5::uuid, null, null,
         pg_catalog.now() - pg_catalog.make_interval(hours => $6::integer),
         null, null, null)`,
      [candidacyId, state, memberId, sourceType, sourceId, hoursAgo],
    );
  await move("cpl_approved", "review_action", null, 48);
  if (!input.sent) return;
  await owner.query(
    `insert into app.campaign_memberships (
       id, campaign_id, campaign_version_id, publication_batch_id, candidacy_id, role_id,
       person_id, status, published_at, first_sent_at
     ) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7::uuid,
       'enrolled', pg_catalog.now() - interval '37 hours',
       pg_catalog.now() - interval '36 hours')`,
    [
      membershipId,
      campaign.campaignId,
      campaign.versionId,
      campaign.batchId,
      candidacyId,
      roleId,
      personId,
    ],
  );
  await move("published", "campaign_membership", membershipId, 36);
  if (input.reply === undefined) return;
  await move("replied", "reply", randomUUID(), 24);
  const conversationId = randomUUID();
  const messageId = randomUUID();
  await owner.query(
    `insert into app.conversations (
       id, company_id, role_id, candidacy_id, channel, provider_connection_id, status
     ) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'email', $5::uuid, 'open')`,
    [conversationId, companyId, roleId, candidacyId, providerConnectionId],
  );
  await owner.query(
    `insert into app.messages (
       id, conversation_id, company_id, role_id, candidacy_id, person_id, channel,
       direction, sender_actor_kind, sender_person_id, subject, body_text,
       provider_connection_id, delivery_status, occurred_at
     ) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, 'email',
       'inbound', 'person', $6::uuid, 'Outcome subject', 'Outcome reply.', $7::uuid,
       'received', pg_catalog.now() - interval '24 hours')`,
    [
      messageId,
      conversationId,
      companyId,
      roleId,
      candidacyId,
      personId,
      providerConnectionId,
    ],
  );
  await owner.query(
    `insert into app.replies (
       message_id, match_status, predicted_label, current_label, current_label_source,
       triage_status, received_at, last_activity_at, address_differs, classification_state
     ) values ($1::uuid, 'matched', $2::app.reply_label, $2::app.reply_label, $3::text,
       'unread', pg_catalog.now() - interval '24 hours',
       pg_catalog.now() - interval '24 hours', false,
       case when $2::text is null then 'not_requested' else 'labelled' end)`,
    [messageId, input.reply.label, input.reply.source],
  );
  await owner.query(
    `update app.conversations set current_label = $2::app.reply_label where id = $1::uuid`,
    [conversationId, input.reply.label],
  );
}

async function providerConnection(
  owner: Client,
  memberId: string,
): Promise<string> {
  await owner.query(
    `insert into app.provider_connections (
       id, provider, scope_type, scope_key, display_name, status, connected_at,
       config_json, capabilities_json, company_id, created_by_member_id
     ) values ($1::uuid, 'instantly', 'global', 'global', 'Outcome sending', 'connected',
       pg_catalog.now(), '{}', '{}', null, $2::uuid)
       on conflict do nothing`,
    [randomUUID(), memberId],
  );
  const found = await owner.query<{ id: string }>(
    `select id from app.provider_connections
      where provider = 'instantly' and scope_type = 'global' and scope_key = 'global'`,
  );
  const id = found.rows[0]?.id;
  if (id === undefined) throw new Error("There is no provider connection");
  return id;
}

async function companyOf(owner: Client, roleId: string): Promise<string> {
  const found = await owner.query<{ companyId: string }>(
    `select company_id as "companyId" from app.roles where id = $1::uuid`,
    [roleId],
  );
  const companyId = found.rows[0]?.companyId;
  if (companyId === undefined) throw new Error("The Role has no Company");
  return companyId;
}

/**
 * The two Roles of the metrics fixture with cost and outcome rows added; see the head of this
 * file for what each holds. The Roles keep the titles of the metrics fixture.
 */
export async function createAutonomousSourcingOutcomeMetricsFixture(
  memberId: string,
): Promise<AutonomousSourcingOutcomeMetricsFixture> {
  const base = await createAutonomousSourcingMetricsFixture(memberId);
  const ratesPerApprovedCents = await withMigrator(async (owner) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const cents = randomInt(100, 10_000);
      const taken = await owner.query(
        `select 1 from app.autonomous_sourcing_searches
          where cost_micro_usd = $1::bigint limit 1`,
        [cents * 70_000],
      );
      if (taken.rowCount === 0) return cents;
    }
    throw new Error("No unused cost per approved candidate was found");
  });
  const ratesSearchCostMicroUsd = ratesPerApprovedCents * 70_000;
  await withMigrator(async (owner) => {
    const connectionId = await providerConnection(owner, memberId);

    // ratesRole: seven engine approvals, 60000 reported, a company check of 9000.
    const rates = base.ratesRole;
    const ratesCompany = await companyOf(owner, rates.roleId);
    await paySearch(owner, rates.roleId, ratesSearchCostMicroUsd, true);
    await companyCheck(owner, rates.roleId, 70_000);
    const ratesChat = await createChatContext(owner, memberId, rates.roleId);
    const exaRun = await insertRun(owner, memberId, rates.roleId, ratesChat, {
      costMicroUsd: 50_000,
      minutesAgo: 600,
      number: 1,
      source: "exa_search",
    });
    await judgeRun(owner, exaRun, 10_000);
    await chatApproval(owner, memberId, rates.roleId, ratesChat, exaRun, 1);
    await chatApproval(owner, memberId, rates.roleId, ratesChat, exaRun, 2);
    await legacyTurn(
      owner,
      memberId,
      rates.roleId,
      ratesCompany,
      ratesChat,
      94_000,
      1_000,
    );
    const ratesCampaign = await createCampaign(
      owner,
      memberId,
      ratesCompany,
      rates.roleId,
    );
    const sourcingReplies: readonly (Reply | undefined)[] = [
      { label: "interested", source: "ai" },
      { label: "interested", source: "member" },
      { label: "not_interested", source: "member" },
      { label: null, source: null },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ];
    for (const reply of sourcingReplies) {
      await outcomeCandidate(
        owner,
        memberId,
        ratesCompany,
        rates.roleId,
        ratesCampaign,
        connectionId,
        reply === undefined
          ? { origin: "sourcing", sent: true }
          : { origin: "sourcing", reply, sent: true },
      );
    }
    for (let index = 0; index < 2; index += 1) {
      await outcomeCandidate(
        owner,
        memberId,
        ratesCompany,
        rates.roleId,
        ratesCampaign,
        connectionId,
        { origin: "sourcing", sent: false },
      );
    }
    await outcomeCandidate(
      owner,
      memberId,
      ratesCompany,
      rates.roleId,
      ratesCampaign,
      connectionId,
      {
        origin: "autonomous_sourcing",
        reply: { label: "interested", source: "ai" },
        sent: true,
      },
    );
    for (let index = 0; index < 2; index += 1) {
      await outcomeCandidate(
        owner,
        memberId,
        ratesCompany,
        rates.roleId,
        ratesCampaign,
        connectionId,
        { origin: "autonomous_sourcing", sent: index === 0 },
      );
    }

    // fewRole: two engine approvals, a search whose cost was not reported, Crustdata chat runs.
    const few: AutonomousSourcingReviewRole = base.fewRole;
    const fewCompany = await companyOf(owner, few.roleId);
    await paySearch(owner, few.roleId, 40_000, false);
    const fewChat = await createChatContext(owner, memberId, few.roleId);
    for (const number of [1, 2]) {
      const runId = await insertRun(owner, memberId, few.roleId, fewChat, {
        costMicroUsd: 0,
        minutesAgo: 600 - number,
        number,
        source: "crust_search",
      });
      if (number === 1) {
        await chatApproval(owner, memberId, few.roleId, fewChat, runId, 1);
      }
    }
    const fewCampaign = await createCampaign(
      owner,
      memberId,
      fewCompany,
      few.roleId,
    );
    for (let index = 0; index < 9; index += 1) {
      await outcomeCandidate(
        owner,
        memberId,
        fewCompany,
        few.roleId,
        fewCampaign,
        connectionId,
        index < 2
          ? {
              origin: "sourcing",
              reply: { label: "interested", source: "member" },
              sent: true,
            }
          : { origin: "sourcing", sent: true },
      );
    }
  });
  return Object.freeze({ ...base, ratesPerApprovedCents });
}
