import type {
  SampleCompanyId,
  SampleRoleId,
} from "@/features/v2/sample-data/shared";

import type { V2ChatAssistantMessage } from "./message";
import type { V2ChatPartData } from "./part-schemas";
import type { V2ChatTarget } from "./shared-schemas";

/**
 * One scripted answer. The chat has no model: a prompt that matches `examples`
 * exactly (after `normaliseV2ChatPrompt`), else one of `patterns` in index
 * order, gets `reply`; anything else gets the fallback reply.
 */
export type V2ScriptedTurn = Readonly<{
  /** `<slug>.<name>`, unique across all turns. */
  id: string;
  examples: readonly [string, ...string[]];
  /** Flags `iu`. Tried in index order when no example matched. */
  patterns: readonly RegExp[];
  /** The company and role the pickers switch to when the answer lands. */
  focus?: Readonly<{ company?: SampleCompanyId; role?: SampleRoleId }>;
  reply: V2ChatAssistantMessage;
}>;

export type V2ProposalOutcome =
  | Readonly<{
      status: "done";
      summary: string;
      openIn?: V2ChatTarget;
      /** Shown once as a toast when this outcome lands. */
      toast?: string;
    }>
  | Readonly<{ status: "failed"; reason: string }>;

/** A write the chat can propose; confirming it only changes chat state. */
export type V2ScriptedProposal = Readonly<{
  /** `<slug>.<name>`, unique across all proposals. */
  id: string;
  /** The assistant text above the card when a part opens the proposal. */
  lead: string;
  /** Its `proposalId` equals `id`. */
  confirmation: V2ChatPartData<"confirmation">;
  /** Attempt n uses `outcomes[min(n, outcomes.length - 1)]`. */
  outcomes: readonly [V2ProposalOutcome, ...V2ProposalOutcome[]];
}>;

export type V2ConfirmationState =
  | Readonly<{ status: "pending" }>
  | Readonly<{ status: "running" }>
  | Readonly<{ status: "cancelled" }>
  | Readonly<{ status: "done"; summary: string; openIn?: V2ChatTarget }>
  | Readonly<{ status: "failed"; reason: string }>;

/**
 * The form a prompt is compared in: lower case, trimmed, runs of whitespace
 * collapsed, trailing question and full stops and exclamation marks removed.
 */
export function normaliseV2ChatPrompt(prompt: string): string {
  return prompt
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/[?.!]+$/u, "")
    .trim();
}
