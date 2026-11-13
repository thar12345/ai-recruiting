/**
 * Job watches: a chat's view of the background job it started. The database
 * owns the rules (a watch opens when the proposal that requested the job
 * settles, a status change on the job moves it, only the owner or a link
 * viewer reads it); these commands only refuse malformed input before a port
 * call. A watch holds identifiers, tokens, counts and times, never a name or a
 * message, so nothing here can carry personal data.
 */

import {
  sourcingRunFailureCodes,
  type SourcingRunFailureCode,
} from "@provena/contracts";

import {
  integerBetween,
  isActor,
  isUuid,
  type AgentConversationActor,
} from "./agent-conversation.ts";

/**
 * Where a watched job is. "Reading profiles" is not a state: the card derives
 * it from the run's scanned count while the state is `searching`.
 */
export const agentJobWatchStates = [
  "queued",
  "searching",
  "judging",
  "done",
  "failed",
  "stopped",
] as const;
export type AgentJobWatchState = (typeof agentJobWatchStates)[number];

export const agentJobWatchSettledStates = [
  "done",
  "failed",
  "stopped",
] as const;
export type AgentJobWatchSettledState =
  (typeof agentJobWatchSettledStates)[number];

export function isAgentJobWatchSettled(state: AgentJobWatchState): boolean {
  return agentJobWatchSettledStates.some((settled) => settled === state);
}

export const agentJobWatchFailureCodes = sourcingRunFailureCodes;
export type AgentJobWatchFailureCode = SourcingRunFailureCode;

export const agentJobWatchLimits = Object.freeze({
  /** The most finished packs the home screen asks for. */
  waitingJobsMaximum: 20,
});

type Refusal<Outcome extends string> = Readonly<{ outcome: Outcome }>;

/** One watch with the facts of its run the card draws. The run's figures are
 * null when the run no longer exists or has not recorded them yet. */
export type AgentJobWatch = Readonly<{
  costCapMicroUsd: number | null;
  costMicroUsd: number | null;
  failureCode: AgentJobWatchFailureCode | null;
  matchCount: number | null;
  nearMissCount: number | null;
  roleId: string | null;
  runId: string;
  runNumber: number | null;
  scannedCount: number | null;
  settledAt: Date | null;
  state: AgentJobWatchState;
  toolCallId: string;
  watchId: string;
}>;

/** A finished candidate pack the Member has not opened yet. */
export type AgentWaitingPack = Readonly<{
  companyName: string;
  conversationId: string;
  conversationTitle: string | null;
  matchCount: number | null;
  roleId: string;
  roleTitle: string;
  runNumber: number;
  settledAt: Date;
  /** Unique to the pack; a run number is unique only within its Role. */
  watchId: string;
}>;

export type LoadAgentJobWatchesCommand = AgentConversationActor &
  Readonly<{ conversationId: string }>;

export type LoadAgentJobWatchesResult =
  | Readonly<{ outcome: "loaded"; watches: readonly AgentJobWatch[] }>
  | Refusal<"actor_forbidden" | "invalid_request" | "not_found">;

export type ListAgentWaitingJobsCommand = AgentConversationActor &
  Readonly<{ limit: number }>;

export type ListAgentWaitingJobsResult =
  | Readonly<{ outcome: "loaded"; packs: readonly AgentWaitingPack[] }>
  | Refusal<"actor_forbidden" | "invalid_request">;

export interface AgentJobWatchPort {
  readonly loadAgentJobWatches: (
    command: LoadAgentJobWatchesCommand,
  ) => Promise<LoadAgentJobWatchesResult>;
  readonly listAgentWaitingJobs: (
    command: ListAgentWaitingJobsCommand,
  ) => Promise<ListAgentWaitingJobsResult>;
}

const invalid = Object.freeze({ outcome: "invalid_request" as const });

export async function loadAgentJobWatches(
  port: Pick<AgentJobWatchPort, "loadAgentJobWatches">,
  command: LoadAgentJobWatchesCommand,
): Promise<LoadAgentJobWatchesResult> {
  if (!isActor(command) || !isUuid(command.conversationId)) return invalid;
  return port.loadAgentJobWatches(command);
}

export async function listAgentWaitingJobs(
  port: Pick<AgentJobWatchPort, "listAgentWaitingJobs">,
  command: ListAgentWaitingJobsCommand,
): Promise<ListAgentWaitingJobsResult> {
  if (
    !isActor(command) ||
    !integerBetween(command.limit, 1, agentJobWatchLimits.waitingJobsMaximum)
  )
    return invalid;
  return port.listAgentWaitingJobs(command);
}
