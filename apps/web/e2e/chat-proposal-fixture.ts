import { randomUUID } from "node:crypto";

import {
  appendConcurrentStrategyVersion,
  createSourcingFixture,
} from "./sourcing-fixture";
import {
  exaCardRows,
  exaChecklistSpec,
  seedExaCardsChat,
} from "./sourcing-cards-fixture";
import type { ChatFixture } from "./chat-fixture";

/**
 * A chat holding a real proposal for a paid search, made the way the agent
 * makes one: a scripted turn answers the four required items of the search
 * brief with the brief tool, then calls `sourcing_propose_search` on an active
 * Role whose Role Brain is approved. The tool saves one unapproved version and
 * writes the proposal through its door under the turn's fence. Nothing here
 * confirms it; the story does that by clicking.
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

/** One flat brief answer with every field null, as the brief tool takes it. */
const emptyAnswer = Object.freeze({
  any: null,
  companies: null,
  countryCodes: null,
  currency: null,
  degreeLevels: null,
  description: null,
  fields: null,
  fundingStages: null,
  highGrowth: null,
  industries: null,
  leadsTeam: null,
  levels: null,
  max: null,
  maxYears: null,
  min: null,
  minTotalRaisedUsd: null,
  minYears: null,
  mustHaves: null,
  note: null,
  places: null,
  quantifier: null,
  relocationOk: null,
  schools: null,
  workMode: null,
});

const requiredItems = [
  "target_companies",
  "excluded_companies",
  "location",
  "seniority",
] as const;

/** The searches a seeded proposal asks for, and the words the card shows for them. */
export const proposedSearches = Object.freeze([
  {
    numResults: 50,
    query: "synthetic account executives who sell analytics software",
  },
  {
    numResults: 30,
    query: "synthetic sales leads at fast-growing analytics companies",
  },
]);

/** One part of a search prompt and who wrote it, as the proposal tool takes it. */
export type PromptSegment = Readonly<{
  source: "inferred" | "member" | "role_brain";
  text: string;
}>;

/** The prompt a seeded proposal carries unless asked for another: all the Member's words. */
export const plainProposedPrompt: readonly PromptSegment[] = Object.freeze([
  {
    source: "member",
    text: "Synthetic account executives for an analytics company.",
  },
]);

/**
 * A prompt with both marks: a part the Role Brain said and a part the agent
 * inferred. The Role Brain mark is only accepted when the brief holds a Role
 * Brain answer, which `roleBrainMustHave` seeds.
 */
export const markedProposedPrompt: readonly PromptSegment[] = Object.freeze([
  { source: "member", text: "Synthetic account executives " },
  { source: "role_brain", text: "who have sold to banks" },
  { source: "member", text: ", " },
  { source: "inferred", text: "at fast-growing analytics companies" },
  { source: "member", text: "." },
]);

/** The Role Brain must-have behind `markedProposedPrompt`'s Role Brain part. */
export const roleBrainMustHave = "Has sold to banks";

/** A revision of `markedProposedPrompt` the agent makes after the Member asks for changes. */
export const revisedProposedPrompt: readonly PromptSegment[] = Object.freeze([
  { source: "member", text: "Synthetic account executives " },
  { source: "role_brain", text: "who have sold to banks" },
  { source: "member", text: ", ideally " },
  { source: "inferred", text: "at fast-growing analytics companies" },
  { source: "member", text: " in Canada." },
]);

/** The words of a prompt, as the card shows them. */
export function promptTextOf(prompt: readonly PromptSegment[]): string {
  return prompt.map((segment) => segment.text).join("");
}

/**
 * A preference a seeded proposal can carry. The compiler turns it into a
 * ranking criterion that names no company, whose company ids are a JSON null:
 * the save door must accept it. A proposal has none unless asked, because the
 * helpers that settle a run by hand write verdicts for the requirement only, and
 * a run with a ranking criterion would stay judging.
 */
export const proposedPreference = "Has led a team of ten.";

export type SeedProposalOptions = Readonly<{
  compensationOverride?: Readonly<{
    baseMax: number | null;
    totalMax: number | null;
    currency: string | null;
    memberWords: string;
  }>;
  memberMessage?: string;
  /** The prompt the proposal carries; the Member's own words when left out. */
  prompt?: readonly PromptSegment[];
  /**
   * A must-have the Role Brain contributed to the brief before the search is
   * proposed, which is what lets the prompt mark a part as from the Role Brain.
   * The brief tool never records one, so it is written the way a confirmed
   * question card writes it.
   */
  roleBrainMustHave?: string;
}>;

const briefAnswers = (expectedVersion: number, roleId: string) => ({
  changes: requiredItems.map((item) => ({
    answer: { ...emptyAnswer, any: true },
    educationRequiredBy: null,
    item,
    origin: "member",
    roleBrainCitations: null,
    roleBrainOrdinal: null,
    status: "answered",
  })),
  expectedVersion,
  roleId,
});

export async function seedProposal(
  chat: ChatFixture,
  memberId: string,
  preferences: readonly string[] = [],
  options: SeedProposalOptions = {},
): Promise<ProposalFixture> {
  const role = await createSourcingFixture(memberId);
  const focus = { companyId: role.companyId, roleId: role.roleId };
  const propose = [
    {
      toolCalls: [
        {
          input: {
            compensationOverride: options.compensationOverride ?? null,
            preferences,
            prompt: options.prompt ?? plainProposedPrompt,
            roleId: role.roleId,
            variants: proposedSearches,
          },
          toolName: "sourcing_propose_search",
        },
      ],
    },
    { text: ["I proposed the search. Confirm it when you are ready."] },
  ];
  const answerBrief = {
    toolCalls: [
      {
        input: briefAnswers(0, role.roleId),
        toolName: "sourcing_update_brief",
      },
    ],
  };
  const proposeTurn = (conversationId: string | null, message: string) =>
    chat.worker.scriptedTurn({
      actor: chat.actor,
      conversationId,
      focus,
      message,
      openGates: ["exa_search"],
      script: conversationId === null ? [answerBrief, ...propose] : propose,
    });
  const roleBrainMustHaveText = options.roleBrainMustHave;
  let turn: Awaited<ReturnType<typeof proposeTurn>>;
  if (roleBrainMustHaveText === undefined) {
    turn = await proposeTurn(
      null,
      options.memberMessage ?? "Run the search for this role",
    );
  } else {
    const answered = await chat.worker.scriptedTurn({
      actor: chat.actor,
      conversationId: null,
      focus,
      message: "Run the search for this role",
      openGates: ["exa_search"],
      script: [answerBrief, { text: ["Your brief is ready."] }],
    });
    await addRoleBrainMustHave(
      chat,
      answered.conversationId,
      roleBrainMustHaveText,
    );
    turn = await proposeTurn(answered.conversationId, "Propose the search");
  }
  const versions = await chat.queryOwner<{
    strategyId: string;
    versionId: string;
  }>(
    `select strategy_row.id as "strategyId", strategy_row.current_version_id as "versionId"
     from app.strategies as strategy_row
     where strategy_row.agent_conversation_id = $1::uuid`,
    [turn.conversationId],
  );
  const proposals = await chat.queryOwner<{ id: string }>(
    "select id from app.agent_proposed_actions where conversation_id = $1::uuid",
    [turn.conversationId],
  );
  const proposalId = proposals[0]?.id;
  if (
    proposals.length !== 1 ||
    proposalId === undefined ||
    versions.length !== 1
  ) {
    throw new Error("Synthetic proposal fixture failed.");
  }
  return Object.freeze({
    chatId: turn.conversationId,
    companyName: role.companyName,
    memberId,
    proposalId,
    roleId: role.roleId,
    roleTitle: role.roleTitle,
    strategyId: versions[0]?.strategyId ?? "",
    versionId: versions[0]?.versionId ?? "",
  });
}

/** A newer brief version whose must-have came from the Role Brain, as a confirmed question card saves it. */
async function addRoleBrainMustHave(
  chat: ChatFixture,
  chatId: string,
  text: string,
): Promise<void> {
  await chat.queryOwner(
    `insert into app.agent_sourcing_briefs (
       conversation_id, company_id, role_id, version_number, brief_json, source,
       created_by_member_id)
     select brief_row.conversation_id, brief_row.company_id, brief_row.role_id,
       brief_row.version_number + 1,
       pg_catalog.jsonb_set(brief_row.brief_json,
         '{items,must_haves}',
         pg_catalog.jsonb_build_object(
           'answer', pg_catalog.jsonb_build_object(
             'mustHaves', pg_catalog.jsonb_build_array(
               pg_catalog.jsonb_build_object('origin', 'role_brain', 'text', $2::text))),
           'citations', '[]'::pg_catalog.jsonb,
           'skipReason', null,
           'source', 'role_brain',
           'status', 'answered')),
       'member', brief_row.created_by_member_id
     from app.agent_sourcing_briefs as brief_row
     where brief_row.conversation_id = $1::uuid
     order by brief_row.version_number desc limit 1`,
    [chatId, text],
  );
}

/** The prompt text a saved version holds, which is what the card showed and approval runs. */
export async function readSavedPrompt(
  chat: ChatFixture,
  versionId: string,
): Promise<string | null> {
  const rows = await chat.queryOwner<{ promptText: string | null }>(
    `select prompt_text as "promptText"
     from app.strategy_versions where id = $1::uuid`,
    [versionId],
  );
  const row = rows[0];
  if (row === undefined) throw new Error("Synthetic version is missing.");
  return row.promptText;
}

/** The ranking criteria a saved version holds, as the save door stored them. */
export async function readSavedRanking(
  chat: ChatFixture,
  versionId: string,
): Promise<ReadonlyArray<Readonly<Record<string, unknown>>>> {
  const rows = await chat.queryOwner<{
    ranking: ReadonlyArray<Readonly<Record<string, unknown>>>;
  }>(
    `select filters_json -> 'ranking' as ranking
     from app.strategy_versions where id = $1::uuid`,
    [versionId],
  );
  const ranking = rows[0]?.ranking;
  if (ranking === undefined) throw new Error("Synthetic version is missing.");
  return ranking;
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

/** The brief changes behind the card, the way another tab or a later turn would save it. */
export async function changeBriefAfterProposal(
  chat: ChatFixture,
  proposal: ProposalFixture,
): Promise<void> {
  await chat.queryOwner(
    `insert into app.agent_sourcing_briefs (
       conversation_id, company_id, role_id, version_number, brief_json, source,
       created_by_member_id)
     select brief_row.conversation_id, brief_row.company_id, brief_row.role_id,
       brief_row.version_number + 1,
       pg_catalog.jsonb_set(brief_row.brief_json,
         '{items,must_haves}',
         '{"answer": {"mustHaves": [{"origin": "member", "text": "Has sold to banks"}]}, "citations": [], "skipReason": null, "source": "member", "status": "answered"}'::pg_catalog.jsonb),
       'member', brief_row.created_by_member_id
     from app.agent_sourcing_briefs as brief_row
     where brief_row.conversation_id = $1::uuid
     order by brief_row.version_number desc limit 1`,
    [proposal.chatId],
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

/**
 * A chat whose search has finished: an approved Exa search of an active Role
 * holding five candidates, with searches left in its plan, linked to the chat
 * the way the agent's own search is, and a brief built through the brief tool
 * that the search's version was compiled from. Find more and revising from the
 * Member's decisions both start here.
 */
export type SearchedChatFixture = Readonly<{
  briefId: string;
  chatId: string;
  companyId: string;
  companyName: string;
  memberId: string;
  /** The finished search, which the chat's pack card names. */
  parentRunId: string;
  roleId: string;
  roleTitle: string;
  strategyId: string;
  versionId: string;
}>;

const seniorityAnswers = Object.freeze({
  lowered: Object.freeze({
    ...emptyAnswer,
    levels: ["mid", "senior"],
    maxYears: 10,
    minYears: 5,
  }),
  original: Object.freeze({
    ...emptyAnswer,
    levels: ["senior", "lead"],
    maxYears: 15,
    minYears: 8,
  }),
});

/** The brief tool's change for seniority, as the Member first answered it or lowered. */
export function seniorityChange(which: "lowered" | "original") {
  return {
    answer: seniorityAnswers[which],
    educationRequiredBy: null,
    item: "seniority",
    origin: "member",
    roleBrainCitations: null,
    roleBrainOrdinal: null,
    status: "answered",
  };
}

function uuidOf(value: string): string {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(value)) {
    throw new Error("Synthetic fixture id is not a uuid.");
  }
  return value;
}

export const searchedCandidates = Object.freeze([
  ...exaCardRows("Match Person", "match", 3),
  ...exaCardRows("Near Person", "near_miss", 2),
]);

export async function seedSearchedChat(
  chat: ChatFixture,
  memberId: string,
): Promise<SearchedChatFixture> {
  const role = await createSourcingFixture(memberId);
  const cards = await seedExaCardsChat(
    role.roleId,
    memberId,
    searchedCandidates,
    { moreAvailable: true },
  );
  const focus = { companyId: role.companyId, roleId: role.roleId };
  const turn = await chat.worker.scriptedTurn({
    actor: chat.actor,
    conversationId: null,
    focus,
    message: "Let's find more people for this role",
    openGates: ["exa_search"],
    script: [
      {
        toolCalls: [
          {
            input: {
              changes: requiredItems.map((item) => ({
                answer:
                  item === "seniority"
                    ? seniorityAnswers.original
                    : { ...emptyAnswer, any: true },
                educationRequiredBy: null,
                item,
                origin: "member",
                roleBrainCitations: null,
                roleBrainOrdinal: null,
                status: "answered",
              })),
              expectedVersion: 0,
              roleId: role.roleId,
            },
            toolName: "sourcing_update_brief",
          },
        ],
      },
      {
        toolCalls: [
          { input: { packId: cards.runId }, toolName: "sourcing_get_pack" },
        ],
      },
      { text: ["Your brief is ready and here is the pack."] },
    ],
  });
  const briefs = await chat.queryOwner<{ id: string }>(
    `select id from app.agent_sourcing_briefs
     where conversation_id = $1::uuid and role_id = $2::uuid
     order by version_number desc limit 1`,
    [turn.conversationId, role.roleId],
  );
  const briefId = briefs[0]?.id;
  if (briefId === undefined) throw new Error("Synthetic brief is missing.");
  // The thread and its version belong to this chat, and the version was built
  // from the brief the chat holds, as `sourcing_propose_search` leaves them.
  await chat.queryOwner(
    `update app.strategies set agent_conversation_id = $2::uuid where id = $1::uuid`,
    [cards.strategyId, turn.conversationId],
  );
  // A version is immutable history, so the fixture writes the link past the
  // trigger the way the other fixtures do: with the trigger off, for this one
  // statement, on ids it has just read.
  await chat.queryOwner(
    `reset role;
     set local session_replication_role = replica;
     set local role provena_migrator;
     update app.strategy_versions
     set agent_sourcing_brief_id = '${uuidOf(briefId)}'::uuid
     where id = '${uuidOf(cards.versionId)}'::uuid`,
  );
  return Object.freeze({
    briefId,
    chatId: turn.conversationId,
    companyId: role.companyId,
    companyName: role.companyName,
    memberId,
    parentRunId: cards.runId,
    roleId: role.roleId,
    roleTitle: role.roleTitle,
    strategyId: cards.strategyId,
    versionId: cards.versionId,
  });
}

/** The Member rejects `count` of the finished search's candidates as too senior, through the review rows the reject door writes. */
export async function rejectAsTooSenior(
  chat: ChatFixture,
  searched: SearchedChatFixture,
  count: number,
): Promise<void> {
  await chat.queryOwner(
    `with picked as (
       select result_row.id as result_id, result_row.candidacy_id,
         pg_catalog.gen_random_uuid() as feedback_id,
         pg_catalog.gen_random_uuid() as action_id
       from app.sourcing_run_results as result_row
       where result_row.sourcing_run_id = $1::uuid
         and result_row.review_disposition = 'pending'
       order by result_row.match_rank nulls last, result_row.id
       limit $3::int
     ), feedback as (
       insert into app.feedback_events (
         id, company_id, role_id, candidacy_id, strategy_version_id, kind,
         reason_code, structured_feedback_json, actor_kind, actor_member_id,
         occurred_at, source_type, source_id)
       select picked.feedback_id, $4::uuid, $5::uuid, picked.candidacy_id,
         $6::uuid, 'cpl_rejection'::app.feedback_kind, 'too_senior',
         '{"schemaVersion": 1, "sourceKind": "standard", "sourceCode": "too_senior", "sourceText": "Too senior", "note": null}'::pg_catalog.jsonb,
         'member'::app.actor_kind, $2::uuid, pg_catalog.clock_timestamp(),
         'review_action', picked.action_id
       from picked returning id
     ), actions as (
       insert into app.review_actions (
         id, sourcing_run_result_id, candidacy_id, action, actor_member_id,
         feedback_event_id, occurred_at)
       select picked.action_id, picked.result_id, picked.candidacy_id,
         'reject'::app.review_action, $2::uuid, picked.feedback_id,
         pg_catalog.clock_timestamp()
       from picked returning sourcing_run_result_id
     )
     update app.sourcing_run_results as result_row
     set review_disposition = 'rejected', reviewed_at = pg_catalog.clock_timestamp()
     where result_row.id in (select sourcing_run_result_id from actions)`,
    [
      searched.parentRunId,
      searched.memberId,
      count,
      searched.companyId,
      searched.roleId,
      searched.versionId,
    ],
  );
}

/** The runs of the Role with the lineage the request door gave them. */
export async function readRunLineage(
  chat: ChatFixture,
  roleId: string,
): Promise<
  readonly Readonly<{
    id: string;
    lineageKind: string | null;
    parentRunId: string | null;
    runNumber: number;
    status: string;
  }>[]
> {
  return chat.queryOwner<{
    id: string;
    lineageKind: string | null;
    parentRunId: string | null;
    runNumber: number;
    status: string;
  }>(
    `select id, lineage_kind as "lineageKind", parent_run_id as "parentRunId",
       run_number as "runNumber", status::text as status
     from app.sourcing_runs where role_id = $1::uuid order by run_number`,
    [roleId],
  );
}
