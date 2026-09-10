import type { OutreachActor } from "./outreach-sending.ts";

/**
 * What Settings may say about a sending provider: the connection row the last
 * probe wrote, and the warm-up position of every mailbox Provena has not
 * retired.
 *
 * The card describes the provider's estate rather than one Role's sending, so
 * the counts span every Role. Nothing here contacts a provider — the
 * reconciliation run writes the row, and this only reads it back.
 */

/** The providers Provena keeps a global sending connection for. */
export const sendingConnectionProviders = Object.freeze(["instantly"] as const);

export type SendingConnectionProvider =
  (typeof sendingConnectionProviders)[number];

export function isSendingConnectionProvider(
  value: string,
): value is SendingConnectionProvider {
  return sendingConnectionProviders.includes(value as never);
}

/**
 * The four positions the card draws. `pending` also covers the absence of a
 * connection row: the first probe creates it, so an environment that has never
 * probed — one with no provider key — has nothing stored and is not configured.
 * A `revoked` row is reported as `disconnected`, because a revoked credential
 * is one Provena cannot send through and the card must not imply otherwise.
 */
export type SendingConnectionStatus =
  "connected" | "degraded" | "disconnected" | "pending";

/** Stored webhook evidence; `unknown` is never promoted to healthy. */
export type SendingWebhookState =
  "disabled" | "healthy" | "lagging" | "missing" | "unknown";

/** Live mailboxes by warm-up position, across every Role. */
export type SendingMailboxCounts = Readonly<{
  failed: number;
  notStarted: number;
  paused: number;
  ready: number;
  warming: number;
}>;

export type ConnectionSummary = Readonly<{
  /** Replies that could not be attributed, across every Role. */
  globalUnmatchedReplyCount: number;
  /**
   * The code the last probe recorded, or null when the last probe succeeded.
   * A lowercase label such as `rate_limited`; never provider prose.
   */
  lastErrorCode: string | null;
  /** When the last probe ran; null until one has. */
  lastHealthCheckAt: Date | null;
  mailboxes: SendingMailboxCounts;
  provider: SendingConnectionProvider;
  status: SendingConnectionStatus;
  /** Lifecycle and lag evidence read from the connection's merged config. */
  webhookState: SendingWebhookState;
}>;

export interface SendingConnectionPort {
  readonly loadSendingConnectionSummary: (
    actor: OutreachActor,
    provider: SendingConnectionProvider,
  ) => Promise<ConnectionSummary | null>;
}

/**
 * Read one provider's connection summary, or null when there is nothing to
 * read: the provider is not one Provena keeps a global connection for, or the
 * caller is not an active Member.
 *
 * A provider without a slice is refused here rather than answered `pending`,
 * so a Settings tile that has no stored connection at all cannot be mistaken
 * for one that has been probed and found unconfigured.
 */
export async function loadSendingConnectionSummary(
  port: SendingConnectionPort,
  actor: OutreachActor,
  provider: string,
): Promise<ConnectionSummary | null> {
  if (!isSendingConnectionProvider(provider)) return null;
  return port.loadSendingConnectionSummary(actor, provider);
}
