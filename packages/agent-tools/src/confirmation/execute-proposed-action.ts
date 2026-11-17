import {
  loadAgentProposedAction,
  type AgentAuditContextPort,
  type AgentJsonObject,
  type AgentProposalCardPort,
  type ProposedActionStatus,
} from "@provena/application";
import {
  beginAgentProposedAction,
  loadAgentProposedActionOrigin,
  settleAgentProposedAction,
  type AgentProposalConfirmationPort,
} from "@provena/application/agent-proposal-confirmation";

import type { RuntimeGate, ToolActor } from "../contract.ts";
import {
  proposalExecutors,
  type ConfirmTierToolName,
} from "./proposal-executors.ts";
import type {
  ProposalExecutor,
  ProposalExecutorPorts,
} from "./proposal-executor.ts";

export type ExecuteProposedActionDependencies = Readonly<{
  /**
   * Attributes the audit rows the executor causes to the proposal the Member
   * is confirming, so each reads "Member X confirmed proposal Y".
   */
  auditContext: AgentAuditContextPort;
  /** Reads the proposal's tool, so its gate is checked before anything is taken. */
  card: Pick<AgentProposalCardPort, "loadAgentProposedAction">;
  confirmation: AgentProposalConfirmationPort;
  /** Defaults to the table of confirm-tier tools; a test supplies its own. */
  executors?: Readonly<Partial<Record<ConfirmTierToolName, ProposalExecutor>>>;
  ports: ProposalExecutorPorts;
}>;

export type ExecuteProposedActionInput = Readonly<{
  /** The confirming Member, from the signed-in session. */
  actor: ToolActor;
  /** Minted by the card, once per mount: the same key is the same click. */
  confirmKey: string;
  correlationId: string;
  /** Batch items the Member left out. */
  excludedItemKeys: readonly string[];
  /** The hash the card was drawn from. */
  expectedPayloadSha256: string;
  /** The gates that are open now, read by the caller from its configuration. */
  openGates: readonly RuntimeGate[];
  proposalId: string;
}>;

export type ExecuteProposedActionResult =
  /** This click ended the proposal, or the confirmation was stale. */
  | Readonly<{
      outboxEventId: string | null;
      outcome: "executed" | "failed" | "partially_executed" | "stale";
      outcomeCode: string | null;
      result: AgentJsonObject | null;
    }>
  /** The proposal had already ended: replayed for the same click. */
  | Readonly<{
      outcome: "already_settled" | "replayed";
      outcomeCode: string | null;
      result: AgentJsonObject | null;
      status: ProposedActionStatus;
    }>
  | Readonly<{ gate: RuntimeGate; outcome: "gate_closed" }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "conversation_archived"
        | "expired"
        | "in_progress"
        | "invalid_request"
        | "not_found"
        | "unavailable";
    }>;

const unavailable = Object.freeze({ outcome: "unavailable" as const });

function executorFor(
  executors: NonNullable<ExecuteProposedActionDependencies["executors"]>,
  toolName: string,
  toolVersion: number,
): ProposalExecutor | null {
  const executor = Object.hasOwn(executors, toolName)
    ? executors[toolName as ConfirmTierToolName]
    : undefined;
  return executor !== undefined &&
    executor.name === toolName &&
    (executor.version === toolVersion ||
      executor.previousVersions.includes(toolVersion))
    ? executor
    : null;
}

/**
 * Confirms one proposal on behalf of its owner. Order matters: the gate is read
 * first, so a closed gate leaves the proposal pending; then the database takes
 * the proposal once (`begin`), the executor runs, and the outcome is written
 * (`settle`). If the executor does not know whether it acted, nothing is
 * settled: the proposal stays held, and a click after the 60 second lease takes
 * it over and runs the executor again. The executor owns what a repeat means:
 * it must report an effect its first attempt already had before it applies any
 * check of the present world, so a takeover never settles refused what was done.
 *
 * Only the web confirm action calls this. It is the one place that holds the
 * confirmation port, and a tool is never given it.
 */
export async function executeProposedAction(
  dependencies: ExecuteProposedActionDependencies,
  input: ExecuteProposedActionInput,
): Promise<ExecuteProposedActionResult> {
  // A form can carry a uuid in capitals. The audit context accepts one form
  // only, and it is opened after `begin` has taken the proposal, so a capital
  // id would otherwise strand the proposal as confirming until its lease
  // passes. The database compares uuids by value, so nothing else changes.
  const proposalId = input.proposalId.toLowerCase();
  const confirmKey = input.confirmKey.toLowerCase();
  try {
    const loaded = await loadAgentProposedAction(dependencies.card, {
      ...input.actor,
      proposalId,
    });
    if (loaded.outcome !== "loaded") return { outcome: loaded.outcome };

    const executor = executorFor(
      dependencies.executors ?? proposalExecutors,
      loaded.proposal.toolName,
      loaded.proposal.toolVersion,
    );
    if (executor === null) return { outcome: "invalid_request" };
    const closedGate = executor.gates.find(
      (gate) => !input.openGates.includes(gate),
    );
    if (closedGate !== undefined) {
      return { gate: closedGate, outcome: "gate_closed" };
    }

    // Read before the proposal is taken, so a row whose origin cannot be read
    // stays pending instead of stranding as confirming.
    const origin = await loadAgentProposedActionOrigin(
      dependencies.confirmation,
      { ...input.actor, proposalId },
    );
    if (origin.outcome !== "loaded") return { outcome: origin.outcome };

    const begun = await beginAgentProposedAction(dependencies.confirmation, {
      ...input.actor,
      confirmKey,
      excludedItemKeys: input.excludedItemKeys,
      expectedPayloadSha256: input.expectedPayloadSha256,
      proposalId,
    });
    switch (begun.outcome) {
      case "begun":
        break;
      case "replayed":
      case "already_settled":
        return {
          outcome: begun.outcome,
          outcomeCode: begun.outcomeCode,
          result: begun.result,
          status: begun.status,
        };
      case "stale":
        return {
          outboxEventId: null,
          outcome: "stale",
          outcomeCode: null,
          result: null,
        };
      case "expired":
      case "in_progress":
      case "conversation_archived":
      case "actor_forbidden":
      case "invalid_request":
      case "not_found":
        return { outcome: begun.outcome };
    }

    // Only the executor runs inside the context. `begin` and `settle` stay
    // outside it: the database checks the context against a confirming
    // proposal, and settling moves the proposal out of that state before it
    // audits, so the settle door names its proposal itself.
    const execution = await dependencies.auditContext.withAgentContext(
      {
        confirmKey,
        kind: "proposal",
        proposedActionId: proposalId,
      },
      () =>
        executor.execute(
          {
            actor: input.actor,
            clock: { now: () => begun.confirmedAt },
            correlationId: input.correlationId,
            idempotencyKey: proposalId,
            ports: dependencies.ports,
            proposal: origin.origin,
          },
          begun.payload,
        ),
    );
    if (execution.status === "unavailable") return unavailable;

    const settled = await settleAgentProposedAction(dependencies.confirmation, {
      ...input.actor,
      confirmKey,
      correlationId: input.correlationId,
      outcomeCode: execution.outcomeCode,
      proposalId,
      result: execution.result,
      status: execution.status,
    });
    // A takeover finished it first: the proposal is held by that click now.
    if (settled.outcome === "stale") return { outcome: "in_progress" };
    if (settled.outcome !== "settled") return unavailable;
    return {
      outboxEventId:
        "outboxEventId" in execution ? execution.outboxEventId : null,
      outcome: execution.status,
      outcomeCode: execution.outcomeCode,
      result: execution.result,
    };
  } catch {
    return unavailable;
  }
}
