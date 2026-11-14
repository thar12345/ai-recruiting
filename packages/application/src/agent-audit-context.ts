/**
 * Who an audited write was done through. The doors know nothing of the agent: a
 * host runs the writes of one tool call or one confirmed proposal inside
 * `withAgentContext`, and the database stamps every audit row they cause with
 * the turn and tool call, or with the proposal, after proving the context
 * against the live turn or proposal. A context that is forged, stale or
 * another Member's aborts the write instead of being ignored.
 */
export type AgentAuditContext =
  /** A write a tool call of a running turn causes. */
  | Readonly<{
      kind: "turn";
      /** The turn's fence. It stays with the host and never reaches tool code. */
      runnerToken: string;
      toolCallId: string;
      turnId: string;
    }>
  /** A write the executor of a proposal the Member is confirming causes. */
  | Readonly<{
      /** The key of the click that holds the proposal. */
      confirmKey: string;
      kind: "proposal";
      proposedActionId: string;
    }>;

/**
 * Opens a context for the database calls `run` makes, and for those only: the
 * context does not outlive `run` and cannot be nested. Whoever holds this port
 * can attribute writes to a turn it holds the runner token of, so a tool is
 * never given it.
 */
export interface AgentAuditContextPort {
  readonly withAgentContext: <T>(
    context: AgentAuditContext,
    run: () => Promise<T>,
  ) => Promise<T>;
}
