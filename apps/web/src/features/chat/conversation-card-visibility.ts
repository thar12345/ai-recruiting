import type { ToolResultKind } from "@provena/contracts";
import type { SourcingBriefItemKey } from "@provena/domain";

import type { AnyChatToolCall } from "@/features/chat/chat-part-contract";
import type { ConversationBlock } from "@/features/chat/conversation-blocks";
import type { SearchProposalStanding } from "@/features/chat/search-proposal-standing";

/**
 * Which tool results the chat draws as cards. The agent calls tools for its own
 * work as much as for the Member: it reads the Role, the Role Brain and the
 * brief again on most turns, looks companies up before it asks, and retries a
 * refused call. Drawing every call gave about four cards a turn, the brief
 * twice with almost nothing changed, and an alarming card for each refusal the
 * agent recovered from. The rules below draw what the Member acts on or asked
 * to see; the rest stays one click away under "What I checked".
 */

/** Cards the Member acts on: always drawn once they settle. */
const actionKinds: ReadonlySet<ToolResultKind> = new Set([
  "candidate_decision_proposal",
  "company_create_proposal",
  "role_activation_proposal",
  "role_archive_proposal",
  "role_draft",
  "role_transcript_request",
  "sourcing_find_more_proposal",
  "sourcing_question",
  "sourcing_run_proposal",
  "sourcing_search_proposal",
]);

/** Results only a Member's question leads to: always drawn. */
const answerKinds: ReadonlySet<ToolResultKind> = new Set([
  "candidate_profile",
  "company_list",
  "conversation_focus",
  "role_choice",
  "role_list",
  "sourcing_feedback",
  "sourcing_pack",
  "sourcing_pack_list",
  "sourcing_run_verdicts",
]);

/**
 * Reads the agent also makes to work: drawn only on a turn that did no sourcing
 * work, where they answer the Member ("tell me about this Role"), and then once
 * each.
 */
const contextKinds: ReadonlySet<ToolResultKind> = new Set([
  "company_brain",
  "company_detail",
  "role_brief",
  "role_detail",
]);

/** The agent's own steps, never a card. */
const stepKinds: ReadonlySet<ToolResultKind> = new Set([
  "company_lookup_results",
  "conversation_title",
  "member_identity",
]);

/** A turn that calls any of these is doing sourcing work, not answering a read. */
const sourcingWorkKinds: ReadonlySet<ToolResultKind> = new Set([
  ...actionKinds,
  "company_lookup_results",
]);

/** What a running step is doing, for the line under a turn that is working. */
export type WorkingStep =
  "brief" | "company" | "companies" | "role" | "roleBrain" | "search";

const workingStepByKind: Partial<Record<ToolResultKind, WorkingStep>> = {
  company_brain: "company",
  company_detail: "company",
  company_lookup_results: "companies",
  role_brief: "roleBrain",
  role_detail: "role",
  sourcing_brief: "brief",
  sourcing_search_proposal: "search",
};

export type ShownBlock = Readonly<{
  block: ConversationBlock;
  /** Brief items that changed since the brief card drawn before this one. */
  briefUpdatedItems: readonly SourcingBriefItemKey[];
  /** A search proposal a newer one replaced: drawn as one line that opens it. */
  replaced: boolean;
}>;

export type TurnCards = Readonly<{
  /** What the turn drew as cards and text, in order. */
  shown: readonly ShownBlock[];
  /** Results kept out of the transcript: the agent's steps and recovered refusals. */
  checked: readonly ConversationBlock[];
  /** The step a running turn is on, when it is one that draws no card. */
  workingStep: WorkingStep | null;
}>;

type Turn = Readonly<{
  blocks: readonly ConversationBlock[];
  status: string;
  turnId: string;
}>;

type ToolBlock = Readonly<{ block: ConversationBlock; call: AnyChatToolCall }>;

function toolOf(block: ConversationBlock): AnyChatToolCall | null {
  return block.part.type === "tool" ? block.part.call : null;
}

function isSettled(call: AnyChatToolCall): boolean {
  return call.state.status === "ok" || call.state.status === "proposed";
}

type BriefItems = Readonly<Record<SourcingBriefItemKey, unknown>>;

function briefItemsOf(call: AnyChatToolCall): BriefItems | null {
  if (call.kind !== "sourcing_brief" || call.state.status !== "ok") return null;
  return call.state.data.brief.items as BriefItems;
}

function changedItems(
  before: BriefItems | null,
  after: BriefItems,
): readonly SourcingBriefItemKey[] {
  if (before === null) return [];
  return (Object.keys(after) as SourcingBriefItemKey[]).filter(
    (key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]),
  );
}

function sameItems(before: BriefItems | null, after: BriefItems): boolean {
  return before !== null && JSON.stringify(before) === JSON.stringify(after);
}

/**
 * Sorts each turn's blocks into what the chat draws, what it keeps under "What
 * I checked", and the step a running turn is on. Pure: it reads only the drawn
 * turns, live turn included, and the search proposal standings.
 *
 * - Text and parts this build cannot draw are always drawn.
 * - A result the Member acts on or asked for is drawn once it settles; a search
 *   proposal a newer one replaced is drawn as one line.
 * - The Role, Role Brain, Company and Company Brain reads are drawn only on a
 *   turn that did no sourcing work, the last of each kind.
 * - The brief is drawn at most once a turn, its last version once the turn
 *   settles, and only when something was saved to it and its items differ from
 *   the brief drawn before it, or on a turn that did no sourcing work, where
 *   the Member asked for it.
 * - Lookups, the title and the identity line are never drawn, nor a refused,
 *   unavailable or conflicting call: the agent's reply says what happened.
 */
export function turnCards(
  turns: readonly Turn[],
  standings: ReadonlyMap<string, SearchProposalStanding>,
): ReadonlyMap<string, TurnCards> {
  const result = new Map<string, TurnCards>();
  let lastShownBrief: BriefItems | null = null;

  for (const turn of turns) {
    const tools: ToolBlock[] = turn.blocks.flatMap((block) => {
      const call = toolOf(block);
      return call === null ? [] : [{ block, call }];
    });
    // Until a turn settles it may still do sourcing work, so its reads wait.
    const sourcingWork =
      turn.status === "running" ||
      tools.some(
        ({ call }) => sourcingWorkKinds.has(call.kind) && isSettled(call),
      );
    const lastOfKind = new Map<ToolResultKind, string>();
    for (const { block, call } of tools) {
      if (isSettled(call)) lastOfKind.set(call.kind, block.key);
    }

    const shown: ShownBlock[] = [];
    const checked: ConversationBlock[] = [];
    let workingStep: WorkingStep | null = null;

    for (const block of turn.blocks) {
      const call = toolOf(block);
      if (call === null) {
        shown.push({ block, briefUpdatedItems: [], replaced: false });
        continue;
      }
      const draws = (replaced = false) =>
        shown.push({ block, briefUpdatedItems: [], replaced });
      const { kind } = call;
      const { status } = call.state;
      const quiet =
        stepKinds.has(kind) ||
        kind === "sourcing_brief" ||
        contextKinds.has(kind);

      if (status === "running") {
        if (quiet) workingStep = workingStepByKind[kind] ?? workingStep;
        else {
          workingStep = workingStepByKind[kind] ?? null;
          draws();
        }
        continue;
      }
      if (
        status === "refused" ||
        status === "unavailable" ||
        status === "conflict"
      ) {
        checked.push(block);
        continue;
      }
      if (status === "cancelled" || status === "redacted") {
        if (quiet) checked.push(block);
        else draws();
        continue;
      }

      if (actionKinds.has(kind) || answerKinds.has(kind)) {
        const replaced =
          kind === "sourcing_search_proposal" &&
          status === "proposed" &&
          standings.get(call.state.proposalId)?.replaced === true;
        draws(replaced);
        continue;
      }
      if (contextKinds.has(kind)) {
        if (!sourcingWork && lastOfKind.get(kind) === block.key) draws();
        else checked.push(block);
        continue;
      }
      if (kind === "sourcing_brief") {
        const items = briefItemsOf(call);
        const last = lastOfKind.get(kind) === block.key;
        // A running turn's brief waits for its last save, and a brief nothing
        // was saved to yet says nothing on a turn that is doing the work.
        const saved =
          call.state.status === "ok" && call.state.data.versionNumber > 0;
        if (
          items !== null &&
          last &&
          turn.status !== "running" &&
          ((saved && !sameItems(lastShownBrief, items)) || !sourcingWork)
        ) {
          shown.push({
            block,
            briefUpdatedItems: changedItems(lastShownBrief, items),
            replaced: false,
          });
          lastShownBrief = items;
        } else {
          checked.push(block);
        }
        continue;
      }
      if (stepKinds.has(kind)) {
        checked.push(block);
        continue;
      }
      draws();
    }

    result.set(turn.turnId, {
      checked,
      shown,
      workingStep: turn.status === "running" ? workingStep : null,
    });
  }
  return result;
}
