import type {
  AgentJsonObject,
  ApproveAndRunSourcingProposalPort,
  CandidateReviewPort,
  CompanyCreationPort,
  RequestedSourcingRunLookupPort,
  RoleActivationPort,
  RoleDashboardPort,
  SourcingBriefPort,
} from "@provena/application";
import type { z } from "zod";

import type { RuntimeGate, ToolActor } from "../contract.ts";

/** The ports an executor needs; the database satisfies all of them. */
export type ProposalExecutorPorts = ApproveAndRunSourcingProposalPort &
  RequestedSourcingRunLookupPort &
  Pick<CompanyCreationPort, "createCompany"> &
  Pick<SourcingBriefPort, "loadAgentSourcingBrief"> &
  Pick<RoleActivationPort, "activateRole"> &
  Pick<RoleDashboardPort, "archiveRole"> &
  Pick<
    CandidateReviewPort,
    "approveReviewedCandidate" | "rejectReviewedCandidate"
  >;

export type ProposalExecutorContext = Readonly<{
  actor: ToolActor;
  /** Pinned to the first confirmation, so a retry hashes the same request. */
  clock: Readonly<{ now: () => Date }>;
  correlationId: string;
  /** The proposal id: the key under which a repeated execution replays. */
  idempotencyKey: string;
  ports: ProposalExecutorPorts;
  /**
   * What the database says about the proposal being confirmed, read from its
   * own row before the confirmation began and never from a form, so an
   * executor can hold a payload to the chat, turn and tool call the proposal
   * was written under.
   */
  proposal: Readonly<{
    conversationId: string;
    toolCallId: string;
    turnId: string;
  }>;
}>;

/** How an execution ended, as the one thing that is written down. */
export type ProposalExecution =
  | Readonly<{
      outcomeCode: string;
      /** The wake for the worker; kept out of the stored result. */
      outboxEventId: string | null;
      /** Identifiers and counts only. */
      result: AgentJsonObject;
      status: "executed" | "partially_executed";
    }>
  | Readonly<{
      outcomeCode: string;
      result: AgentJsonObject | null;
      status: "failed" | "stale";
    }>
  /** Nothing is known to have happened: the proposal stays held and a later click takes over. */
  | Readonly<{ status: "unavailable" }>;

export type ProposalExecutor = Readonly<{
  /** Validates the payload itself; a payload it refuses is a failed proposal. */
  execute: (
    context: ProposalExecutorContext,
    payload: unknown,
  ) => Promise<ProposalExecution>;
  gates: readonly RuntimeGate[];
  name: string;
  /**
   * Older versions of the tool whose proposals this executor still runs,
   * because their payload is the one it reads. A version not listed here, and
   * not `version`, is refused, as is every version of an executor that lists none.
   */
  previousVersions: readonly number[];
  version: number;
}>;

/** A proposal ended without running: the payload is not what the tool wrote. */
export const payloadInvalid: ProposalExecution = Object.freeze({
  outcomeCode: "payload_invalid",
  result: null,
  status: "failed",
});

/**
 * Binds a typed payload schema to an executor, so every executor reads its
 * payload through a strict schema before it does anything.
 */
export function defineProposalExecutor<P>(
  definition: Readonly<{
    execute: (
      context: ProposalExecutorContext,
      payload: P,
    ) => Promise<ProposalExecution>;
    gates: readonly RuntimeGate[];
    name: string;
    payload: z.ZodType<P>;
    previousVersions?: readonly number[];
    version: number;
  }>,
): ProposalExecutor {
  return Object.freeze({
    execute: async (context, rawPayload) => {
      const parsed = definition.payload.safeParse(rawPayload);
      return parsed.success
        ? definition.execute(context, parsed.data)
        : payloadInvalid;
    },
    gates: definition.gates,
    name: definition.name,
    previousVersions: definition.previousVersions ?? [],
    version: definition.version,
  });
}
