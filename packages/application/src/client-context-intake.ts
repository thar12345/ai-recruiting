import {
  normalizeConnectorContextItemPart,
  type ConnectorContextItemPart,
  type ConnectorContextItemPartInput,
} from "@provena/domain";

import type { McpConnectionScope } from "./client-connection-calls.ts";

/**
 * One part of one context item, as the accept door takes it. The Company comes
 * from the scope the access token resolved, never from the assistant's input.
 */
export type ContextItemPartCommand = McpConnectionScope &
  ConnectorContextItemPart &
  Readonly<{
    /** The ask the assistant says the item answers, or null for an unsolicited item. */
    askId: string | null;
    /** The opaque Role reference the assistant was shown, or null. The door resolves it. */
    roleReference: string | null;
    correlationId: string;
  }>;

/**
 * How the item stands against the ask it named: linked while the ask could be answered when the
 * item's first part arrived, closed when it could not (the item is kept as unsolicited context in
 * the ask's scope), none when it named no ask.
 */
export const contextItemAskStatuses = Object.freeze([
  "linked",
  "closed",
  "none",
] as const);

export type ContextItemAskStatus = (typeof contextItemAskStatuses)[number];

export type ContextItemPartResult =
  | Readonly<{
      outcome: "accepted";
      itemId: string;
      /** Null when the item was already complete, so this part wrote no event. */
      outboxEventId: string | null;
      askStatus: ContextItemAskStatus;
    }>
  | Readonly<{
      outcome: "received";
      itemId: string;
      receivedPartCount: number;
      partCount: number;
      askStatus: ContextItemAskStatus;
    }>
  | Readonly<{
      outcome: "duplicate";
      itemId: string;
      askStatus: ContextItemAskStatus;
    }>
  | Readonly<{
      outcome:
        | "source_not_allowed"
        | "too_large"
        | "limit_reached"
        | "not_found"
        | "part_conflict"
        | "idempotency_conflict"
        | "invalid_request";
    }>;

/** The worker door behind a connector's submission of context. */
export interface ClientContextIntakePort {
  acceptContextItemPart(
    command: ContextItemPartCommand,
  ): Promise<ContextItemPartResult>;
}

export type AcceptClientContextItemPartInput = Readonly<{
  scope: McpConnectionScope;
  askId: string | null;
  roleReference: string | null;
  part: ConnectorContextItemPartInput;
  correlationId: string;
}>;

const uuidPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

/**
 * Hand one part of a context item to the database. A malformed scope, ask id,
 * Role reference or part, and a part over the per-call limit, are answered here without
 * calling the port, so the text of a bad call travels no further. A port
 * failure propagates as the port threw it: the repository replaces every
 * database error with one that holds no text, and nothing here catches, logs
 * or rewrites it.
 */
export function acceptClientContextItemPart(
  port: ClientContextIntakePort,
  input: AcceptClientContextItemPartInput,
  now: Date,
): Promise<ContextItemPartResult> {
  if (
    !isUuid(input.scope.connectionId) ||
    !isUuid(input.scope.companyId) ||
    !isUuid(input.correlationId) ||
    (input.askId !== null && !isUuid(input.askId)) ||
    (input.roleReference !== null && !isUuid(input.roleReference))
  ) {
    return Promise.resolve({ outcome: "invalid_request" });
  }
  const normalized = normalizeConnectorContextItemPart(input.part, now);
  if (!normalized.ok) return Promise.resolve({ outcome: normalized.code });
  return port.acceptContextItemPart({
    connectionId: input.scope.connectionId,
    companyId: input.scope.companyId,
    askId: input.askId,
    roleReference: input.roleReference,
    ...normalized.value,
    correlationId: input.correlationId,
  });
}
