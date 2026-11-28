import type {
  HeyReachConversationFact,
  HeyReachDiscoveryResult,
  HeyReachInboxCursor,
  HeyReachInboxFailure,
  HeyReachMessageFact,
} from "./heyreach-inbox-port.ts";

export type LinkedInInboxFence = Readonly<{
  pollId: string;
  claimToken: string;
  generation: number;
}>;
export type LinkedInInboxClaim = LinkedInInboxFence &
  Readonly<{
    outcome: "claimed";
    enrollmentId: string;
    companyId: string;
    roleId: string;
    candidacyId: string;
    providerConnectionId: string;
    workspaceId: string;
    senderAccountId: string;
    physicalSenderId: string;
    providerAccountId: string;
    profileUrl: string;
    firstManagedActionId: string;
    historyStartAt: string;
    leaseExpiresAt: string;
    mode: "discovery" | "thread";
    externalThreadId: string | null;
    discoveryTo: string;
    pageSize: number;
    cursor: HeyReachInboxCursor | null;
  }>;
export type LinkedInInboxSettlement = Readonly<{
  outcome: "persisted" | "held" | "stale" | "invalid_request";
  observationsCreated: number;
  messagesCreated: number;
}>;

/** One claim durably admits exactly one read and charges the shared workspace
 * rolling budget. Rich claims/results stay inside the worker step; events,
 * telemetry and step results contain only identifiers or aggregate counts. */
export interface LinkedInInboxStore {
  claimLinkedInInboxPoll(
    command: Readonly<{ providerWorkspaceId: string }>,
  ): Promise<LinkedInInboxClaim | Readonly<{ outcome: "unavailable" }>>;
  settleLinkedInInboxDiscovery(
    command: LinkedInInboxFence &
      Readonly<{
        result: Extract<HeyReachDiscoveryResult, { outcome: "observed" }>;
      }>,
  ): Promise<LinkedInInboxSettlement>;
  settleLinkedInInboxThread(
    command: LinkedInInboxFence &
      Readonly<{
        conversation: HeyReachConversationFact;
        /** Application removes all pre-boundary and exact-boundary content.
         * SQL repeats the strict timestamp admission before storing anything. */
        messages: readonly HeyReachMessageFact[];
        sourceMessageCount: number;
        excludedBeforeBoundaryCount: number;
        boundaryAmbiguousCount: number;
        historyCoverage: "reported_count_matches" | "reported_count_gap";
      }>,
  ): Promise<LinkedInInboxSettlement>;
  failLinkedInInboxPoll(
    command: LinkedInInboxFence & Readonly<{ errorCode: HeyReachInboxFailure }>,
  ): Promise<"settled" | "stale">;
  redactLinkedInInboxObservations(
    command: Readonly<{ limit: number }>,
  ): Promise<number>;
}
