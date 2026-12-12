import type { ProviderCallContext } from "./outreach-ports.ts";

export type HeyReachInboxFailure =
  | "configuration_unavailable"
  | "invalid_request"
  | "deadline_expired"
  | "unauthorized"
  | "rate_limited"
  | "not_found"
  | "http_rejected"
  | "response_invalid"
  | "response_too_large"
  | "scope_mismatch"
  | "pagination_inconsistent"
  | "read_failed";
export type HeyReachInboxCursor = Readonly<{
  value: string;
  scopeHash: string;
}>;
export type HeyReachConversationScope = Readonly<{
  workspaceId: string;
  senderAccountId: string;
  profileUrl: string;
}>;
export type HeyReachConversationDiscovery = HeyReachConversationScope &
  Readonly<{
    from: string | null;
    to: string;
    limit: number;
    cursor: HeyReachInboxCursor | null;
  }>;
export type HeyReachConversationFact = Readonly<{
  conversationId: string;
  senderAccountId: string;
  profileUrl: string;
  lastMessageAt: string | null;
  reportedTotalMessages: number;
}>;
export type HeyReachMessageFact = Readonly<{
  messageId: string;
  occurredAt: string;
  direction: "inbound" | "outbound" | "unknown";
  senderMarker: string | null;
  body: string | null;
  subject: string | null;
  postLink: string | null;
  isInMail: boolean;
  kind: "text" | "voice" | "unknown";
  providerType: string | null;
}>;
export type HeyReachDiscoveryResult =
  | Readonly<{
      outcome: "observed";
      conversations: readonly HeyReachConversationFact[];
      nextCursor: HeyReachInboxCursor | null;
      reportedTotalCount: number;
      timeBounds: "advisory";
      absenceProof: false;
    }>
  | Readonly<{ outcome: "unavailable"; errorCode: HeyReachInboxFailure }>;
export type HeyReachThreadResult =
  | Readonly<{
      outcome: "observed";
      conversation: HeyReachConversationFact;
      messages: readonly HeyReachMessageFact[];
      historyCoverage: "reported_count_matches" | "reported_count_gap";
      messagePagination: "not_documented";
      absenceProof: false;
    }>
  | Readonly<{ outcome: "unavailable"; errorCode: HeyReachInboxFailure }>;

/** Caller admits each read under its durable API budget and trusted sender and
 * enrollment scope. Results are protected short-lived data, never job/event or
 * telemetry payloads. Persist only attributable recruiting history after the
 * verified first managed outreach boundary. Unknown directions require a hold.
 */
export interface HeyReachInboxPort {
  discover(
    request: HeyReachConversationDiscovery,
    context: ProviderCallContext,
  ): Promise<HeyReachDiscoveryResult>;
  readThread(
    request: HeyReachConversationScope & Readonly<{ conversationId: string }>,
    context: ProviderCallContext,
  ): Promise<HeyReachThreadResult>;
}
