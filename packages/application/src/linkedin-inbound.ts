export type LinkedInInboundDisposition =
  "attributed" | "pre_boundary_history" | "quarantined" | "outbound_echo";
export type LinkedInInboundQuarantineReason =
  | "direction_unproven"
  | "thread_contested"
  | "poll_conflict"
  | "evidence_redacted"
  | "control_inventory_incomplete"
  | "scope_mismatch";

/** One call reduces at most one persisted observation in one transaction.
 * The result names only identifiers, counts and closed codes: no body,
 * profile or Person identity leaves the database. */
export type LinkedInInboundReduction =
  | Readonly<{ outcome: "idle" | "invalid_request" }>
  | Readonly<{
      outcome: "reduced";
      observationId: string;
      disposition: LinkedInInboundDisposition;
      /** Present only for a quarantine. */
      reasonCode: LinkedInInboundQuarantineReason | null;
      /** Present only for an attributed capture. */
      messageId: string | null;
      conversationId: string | null;
      /** Remote Stop intents appended in the same transaction. */
      intentsCreated: number;
    }>;

/** A persisted observation without a disposition is itself the durable
 * signal; the reducer ignores the provider read gate so capture, holds and
 * quarantine keep working while polling is disabled. */
export interface LinkedInInboundReducerStore {
  reduceLinkedInInboundObservation(
    command: Readonly<{ correlationId: string }>,
  ): Promise<LinkedInInboundReduction>;
}
