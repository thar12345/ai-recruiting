import type {
  ProviderCallContext,
  ProviderErrorKind,
} from "./outreach-ports.ts";

/** HeyReach `inbox/SendMessage` into one existing conversation of one
 * connected LinkedIn account. Every field is the frozen send intent; nothing
 * here is chosen by the adapter. */
export type HeyReachReplyRequest = Readonly<{
  workspaceId: string;
  /** The original physical sender's HeyReach LinkedIn account id. */
  senderAccountId: string;
  conversationId: string;
  /** Normalized Member text, 1–4000 characters. */
  message: string;
}>;

/** A definite refusal: the request demonstrably did not reach HeyReach or
 * HeyReach refused it. `provider_rate_limited` is never retried automatically:
 * a CPL writes again instead. */
export const heyReachReplyRejectionCodes = Object.freeze([
  "heyreach_reply_configuration_unavailable",
  "heyreach_reply_input_invalid",
  "heyreach_reply_deadline_expired_before_call",
  "provider_unauthorized",
  "provider_not_found",
  "provider_conflict",
  "provider_rate_limited",
  "provider_request_invalid",
] as const);
export type HeyReachReplyRejectionCode =
  (typeof heyReachReplyRejectionCodes)[number];

/** The message may have been sent. Only the inbox echo settles it. */
export const heyReachReplyAmbiguousCodes = Object.freeze([
  "provider_timeout",
  "provider_unavailable",
  "provider_response_malformed",
] as const);
export type HeyReachReplyAmbiguousCode =
  (typeof heyReachReplyAmbiguousCodes)[number];

export type HeyReachReplyResult =
  | Readonly<{
      /** HeyReach answers an empty 2xx and names no message, so this proves
       * only acceptance; the inbox echo confirms delivery. */
      outcome: "acknowledged";
      contactProof: false;
    }>
  | Readonly<{
      outcome: "rejected";
      errorCode: HeyReachReplyRejectionCode;
      kind: ProviderErrorKind;
      retryable: false;
    }>
  | Readonly<{
      outcome: "ambiguous";
      reasonCode: HeyReachReplyAmbiguousCode;
    }>;

/** Performs at most one HTTP request and never retries. The caller must hold a
 * durable possible-dispatch mark before calling. The request is protected data
 * and never leaves the private worker step. */
export interface HeyReachReplyPort {
  sendMessage(
    request: HeyReachReplyRequest,
    context: ProviderCallContext,
  ): Promise<HeyReachReplyResult>;
}
