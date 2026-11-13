import { randomUUID } from "node:crypto";

import {
  approveCurrentSourcingVersion,
  createSourcingFixture,
} from "./sourcing-fixture";
import { exaChecklistSpec, seedExaStrategy } from "./sourcing-cards-fixture";
import type { ChatFixture } from "./chat-fixture";
import { appendConcurrentStrategyVersion } from "./sourcing-fixture";

/**
 * A chat holding a real proposal for a paid search, made the way the agent
 * makes one: a scripted turn calls `sourcing_run_search` on an active Role
 * whose Exa search is saved and approved, and the tool writes the proposal
 * through its door under the turn's fence. Nothing here confirms it; the story
 * does that by clicking.
 */
export type ProposalFixture = Readonly<{
  chatId: string;
  companyName: string;
  memberId: string;
  proposalId: string;
  roleId: string;
  roleTitle: string;
  strategyId: string;
  versionId: string;
}>;

export async function seedProposal(
  chat: ChatFixture,
  memberId: string,
): Promise<ProposalFixture> {
  const role = await createSourcingFixture(memberId);
  const strategy = await seedExaStrategy(role.roleId);
  await approveCurrentSourcingVersion(strategy.strategyId);
  const turn = await chat.worker.scriptedTurn({
    actor: chat.actor,
    conversationId: null,
    focus: { companyId: role.companyId, roleId: role.roleId },
    message: "Run the saved search for this role",
    openGates: ["exa_search"],
    script: [
      {
        toolCalls: [
          {
            input: { roleId: role.roleId, threadId: null },
            toolName: "sourcing_run_search",
          },
        ],
      },
      { text: ["I proposed the search. Confirm it when you are ready."] },
    ],
  });
  const proposals = await chat.queryOwner<{ id: string }>(
    "select id from app.agent_proposed_actions where conversation_id = $1::uuid",
    [turn.conversationId],
  );
  const proposalId = proposals[0]?.id;
  if (proposals.length !== 1 || proposalId === undefined) {
    throw new Error("Synthetic proposal fixture failed.");
  }
  return Object.freeze({
    chatId: turn.conversationId,
    companyName: role.companyName,
    memberId,
    proposalId,
    roleId: role.roleId,
    roleTitle: role.roleTitle,
    strategyId: strategy.strategyId,
    versionId: strategy.versionId,
  });
}

export type ProposalRow = Readonly<{
  confirmedBy: string | null;
  outcomeCode: string | null;
  result: Record<string, unknown> | null;
  status: string;
}>;

export async function readProposal(
  chat: ChatFixture,
  proposalId: string,
): Promise<ProposalRow> {
  const rows = await chat.queryOwner<{
    confirmedBy: string | null;
    outcomeCode: string | null;
    result: Record<string, unknown> | null;
    status: string;
  }>(
    `select status, outcome_code as "outcomeCode", result_json as result,
       confirmed_by_member_id as "confirmedBy"
     from app.agent_proposed_actions where id = $1::uuid`,
    [proposalId],
  );
  const row = rows[0];
  if (row === undefined) throw new Error("Synthetic proposal row is missing.");
  return row;
}

/** How many searches the Role has had requested, whatever their state. */
export async function countSearchRuns(
  chat: ChatFixture,
  roleId: string,
): Promise<number> {
  const rows = await chat.queryOwner<{ count: number }>(
    "select count(*)::int as count from app.sourcing_runs where role_id = $1::uuid",
    [roleId],
  );
  return rows[0]?.count ?? 0;
}

/** Moves the proposal's whole life back, so it ended a while ago. */
export async function expireProposal(
  chat: ChatFixture,
  proposalId: string,
): Promise<void> {
  await chat.queryOwner(
    `update app.agent_proposed_actions
     set created_at = created_at - interval '2 hours',
       expires_at = expires_at - interval '2 hours'
     where id = $1::uuid`,
    [proposalId],
  );
}

/** Leaves the proposal a few seconds, so its countdown can reach zero in a story. */
export async function shortenProposal(
  chat: ChatFixture,
  proposalId: string,
  seconds: number,
): Promise<void> {
  await chat.queryOwner(
    `update app.agent_proposed_actions
     set created_at = pg_catalog.clock_timestamp() - interval '1 hour',
       expires_at = pg_catalog.clock_timestamp() + make_interval(secs => $2::int)
     where id = $1::uuid`,
    [proposalId, seconds],
  );
}

/** The strategy changes behind the card, the way another tab's save would. */
export async function changeStrategyAfterProposal(
  proposal: ProposalFixture,
): Promise<void> {
  await appendConcurrentStrategyVersion(
    proposal.roleId,
    proposal.memberId,
    exaChecklistSpec,
    "Account executives",
    "Held the current role for two years",
    `Narrowed ${randomUUID().slice(0, 8)}`,
    proposal.strategyId,
  );
}

export async function readProposalAuditRows(
  chat: ChatFixture,
  proposalId: string,
): Promise<readonly string[]> {
  const rows = await chat.queryOwner<{ after: string }>(
    `select after_json::text as after from app.audit_events
     where resource_type = 'agent_proposed_action' and resource_id = $1::uuid`,
    [proposalId],
  );
  return rows.map((row) => row.after);
}

/** The run a confirmed proposal started, read from the result it settled with. */
export async function readStartedRun(
  chat: ChatFixture,
  proposalId: string,
): Promise<Readonly<{ runId: string; runNumber: number }>> {
  const row = await readProposal(chat, proposalId);
  const runId = row.result?.runId;
  const runNumber = row.result?.runNumber;
  if (typeof runId !== "string" || typeof runNumber !== "number") {
    throw new Error("The proposal did not start a run.");
  }
  return { runId, runNumber };
}

export type RunProgress = Readonly<{
  failureCode?: string;
  matchCount?: number;
  nearMissCount?: number;
  scannedCount?: number;
  status: "cancelled" | "completed" | "evaluating" | "failed" | "running";
}>;

/**
 * Moves a run's status and counts the way a worker's doors would leave them,
 * in one write, so the status trigger tells the chats watching it. A settled
 * status gets its completion time, and a failed one its code.
 */
export async function moveRun(
  chat: ChatFixture,
  runId: string,
  progress: RunProgress,
): Promise<void> {
  await chat.queryOwner(
    `update app.sourcing_runs
     set status = $2::app.run_status,
       failure_code = $3::text,
       scanned_count = coalesce($4::int, scanned_count),
       match_count = coalesce($5::int, match_count),
       near_miss_count = coalesce($6::int, near_miss_count),
       started_at = case when $2::text = 'queued' then null
         else coalesce(started_at, pg_catalog.clock_timestamp()) end,
       completed_at = case when $2::text in ('completed', 'failed', 'cancelled')
         then pg_catalog.clock_timestamp() end
     where id = $1::uuid`,
    [
      runId,
      progress.status,
      progress.failureCode ?? null,
      progress.scannedCount ?? null,
      progress.matchCount ?? null,
      progress.nearMissCount ?? null,
    ],
  );
}

export type WatchRow = Readonly<{
  settled: boolean;
  state: string;
}>;

/** The chat's watch on a run, or null while the settle has not opened one. */
export async function readWatch(
  chat: ChatFixture,
  runId: string,
): Promise<WatchRow | null> {
  const rows = await chat.queryOwner<WatchRow>(
    `select state, settled_at is not null as settled
     from app.agent_job_watches where resource_id = $1::uuid`,
    [runId],
  );
  return rows[0] ?? null;
}

/** What the database says about the chat's dot: unread means attention is newer than the last view. */
export async function readChatUnread(
  chat: ChatFixture,
  chatId: string,
): Promise<boolean> {
  const rows = await chat.queryOwner<{ unread: boolean }>(
    `select coalesce(attention_at > last_viewed_at, false) as unread
     from app.agent_conversations where id = $1::uuid`,
    [chatId],
  );
  return rows[0]?.unread === true;
}

/** Everything a watch holds and every job note the chat was given, as text. */
export async function readWatchFootprint(
  chat: ChatFixture,
  chatId: string,
): Promise<readonly string[]> {
  const watches = await chat.queryOwner<{ row: string }>(
    `select to_jsonb(watch)::text as row from app.agent_job_watches as watch
     where conversation_id = $1::uuid`,
    [chatId],
  );
  const notes = await chat.queryOwner<{ text: string }>(
    `select text from app.agent_messages
     where conversation_id = $1::uuid and text like 'Job %'`,
    [chatId],
  );
  return [...watches.map((row) => row.row), ...notes.map((row) => row.text)];
}
