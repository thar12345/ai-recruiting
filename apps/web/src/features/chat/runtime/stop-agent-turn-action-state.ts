/**
 * What stopping an agent turn tells the Chat shell. It sits apart from
 * `stop-agent-turn-actions.ts` so a client component can import the union
 * without pulling that module's `server-only` imports into the browser bundle.
 */

export type StopAgentTurnActionState =
  | Readonly<{ status: "stopped" }>
  /** The turn had already finished, failed or been interrupted. */
  | Readonly<{ status: "settled" }>
  | Readonly<{
      status: "error";
      code: "forbidden" | "invalid" | "not_found" | "unavailable";
    }>;
