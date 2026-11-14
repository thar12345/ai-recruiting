import { AsyncLocalStorage } from "node:async_hooks";

import type { AgentAuditContext } from "@provena/application";

const lowercaseUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

const turnKeys = ["kind", "runnerToken", "toolCallId", "turnId"] as const;
const proposalKeys = ["confirmKey", "kind", "proposedActionId"] as const;

function hasExactKeys(value: object, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  return (
    actual.length === keys.length &&
    actual.every((key, index) => key === keys[index])
  );
}

function isLowercaseUuid(value: unknown): value is string {
  return typeof value === "string" && lowercaseUuidPattern.test(value);
}

/**
 * The text `private.stamp_audit_agent_context` reads from the transaction-local
 * setting `provena.agent_context`: version 1, exactly the keys of one kind and
 * lowercase uuids. Anything else is not a context, so a host bug fails before
 * a query runs, and the trigger never has to accept a shape it did not define.
 */
export function serializeAgentAuditContext(
  context: AgentAuditContext,
): string | null {
  if (typeof context !== "object" || context === null) return null;
  if (context.kind === "turn") {
    if (
      !hasExactKeys(context, turnKeys) ||
      !isLowercaseUuid(context.turnId) ||
      !isLowercaseUuid(context.toolCallId) ||
      !isLowercaseUuid(context.runnerToken)
    )
      return null;
    return JSON.stringify({
      kind: "turn",
      runnerToken: context.runnerToken,
      toolCallId: context.toolCallId,
      turnId: context.turnId,
      v: 1,
    });
  }
  if (context.kind === "proposal") {
    if (
      !hasExactKeys(context, proposalKeys) ||
      !isLowercaseUuid(context.proposedActionId) ||
      !isLowercaseUuid(context.confirmKey)
    )
      return null;
    return JSON.stringify({
      confirmKey: context.confirmKey,
      kind: "proposal",
      proposedActionId: context.proposedActionId,
      v: 1,
    });
  }
  return null;
}

export interface AgentAuditScope {
  /** The serialized context of the async chain that is running, if any. */
  readonly current: () => string | undefined;
  /**
   * Runs `run` with a context that every query it causes carries, however
   * deep in its async chain. One scope belongs to one Database facade, so a
   * context never crosses to another handle that shares the pool. A context
   * that is malformed, or opened inside another, is refused before `run`.
   */
  readonly run: <T>(
    context: AgentAuditContext,
    run: () => Promise<T>,
  ) => Promise<T>;
}

export function createAgentAuditScope(
  createError: () => Error,
): AgentAuditScope {
  const storage = new AsyncLocalStorage<string>();
  return {
    current: () => storage.getStore(),
    run: async (context, run) => {
      const serialized = serializeAgentAuditContext(context);
      if (serialized === null || storage.getStore() !== undefined)
        throw createError();
      return storage.run(serialized, run);
    },
  };
}
