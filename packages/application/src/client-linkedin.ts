import type { OutreachActor } from "./outreach-sending.ts";

export type ClientLinkedInStatus =
  | "pending"
  | "connecting"
  | "awaiting_pin"
  | "verifying"
  | "connected"
  | "rejected"
  | "unknown"
  | "disconnected"
  | "restricted"
  | "revoked"
  | "expired";

export type ClientLinkedInInvitationCommand = Readonly<{
  action: "invite" | "revoke";
  companyId: string;
  roleId: string;
  invitationId: string | null;
  expectedLockVersion: number;
  expectedProfileUrl: string | null;
  senderTitle: string | null;
  proxyCountryCode: string | null;
  tokenHash: string | null;
  idempotencyKey: string;
  correlationId: string;
}>;
export type ClientLinkedInRefusal =
  | "actor_forbidden"
  | "not_found"
  | "invalid_request"
  | "state_conflict"
  | "idempotency_conflict"
  | "workspace_unavailable";
export type ClientLinkedInInvitationResult =
  | Readonly<{
      outcome: "accepted";
      invitationId: string;
      lockVersion: number;
      expiresAt: string;
    }>
  | Readonly<{ outcome: ClientLinkedInRefusal }>;

export type PublicClientLinkedInInvitation =
  | Readonly<{
      outcome: "loaded";
      companyName: string;
      roleTitle: string;
      expectedProfileUrl: string;
      expiresAt: string;
      status: ClientLinkedInStatus;
      attemptId: string | null;
      canConnect: boolean;
      canSubmitPin: boolean;
      canReconnect: boolean;
      lockVersion: number;
    }>
  | Readonly<{ outcome: "unavailable" }>;

export type ClientLinkedInProviderObservation =
  | Readonly<{
      status:
        | "connecting"
        | "awaiting_pin"
        | "verifying"
        | "disconnected"
        | "restricted";
      providerAccountId: string;
    }>
  | Readonly<{
      status: "connected";
      providerAccountId: string;
      profileUrl: string;
      fullName: string;
      email: string | null;
    }>
  | Readonly<{
      status: "rejected" | "unknown";
      failureCode:
        | "invalid_credentials"
        | "challenge_expired"
        | "restricted"
        | "provider_unavailable"
        | "identity_conflict"
        | "outcome_unknown";
    }>;

export type ClientLinkedInAttemptClaim = Readonly<{
  outcome: "claimed";
  attemptId: string;
  claimToken: string;
  generation: number;
  operation: "connect" | "pin" | "poll" | "reconnect";
  providerConnectionId: string;
  providerWorkspaceId: string;
  proxyCountryCode: string;
  providerAccountId: string | null;
  expectedProfileUrl: string;
}>;
export type ClientLinkedInClaimResult =
  | ClientLinkedInAttemptClaim
  | Readonly<{
      outcome: "unavailable" | "busy" | "uncertain" | "invalid_request";
    }>;

export type ClientLinkedInSetup =
  | Readonly<{
      outcome: "loaded";
      roleSender: Readonly<{
        senderAccountId: string;
        senderTitle: string;
        lockVersion: number;
      }> | null;
      invitations: readonly Readonly<{
        id: string;
        expectedProfileUrl: string;
        status: ClientLinkedInStatus;
        expiresAt: string;
        lockVersion: number;
      }>[];
      hasMore: boolean;
      senders: readonly Readonly<{
        id: string;
        profileUrl: string;
        fullName: string;
        status: "connected" | "disconnected" | "restricted" | "unknown";
        verifiedAt: string;
        ownerName: string | null;
      }>[];
    }>
  | Readonly<{ outcome: "actor_forbidden" | "not_found" }>;

export type AttachClientLinkedInSenderCommand = Readonly<{
  companyId: string;
  roleId: string;
  senderAccountId: string;
  senderTitle: string;
  expectedLockVersion: number;
  idempotencyKey: string;
  correlationId: string;
}>;
export type AttachClientLinkedInSenderResult =
  | Readonly<{
      outcome: "accepted";
      senderAccountId: string;
      lockVersion: number;
    }>
  | Readonly<{ outcome: ClientLinkedInRefusal }>;

export interface ClientLinkedInPort {
  attachClientLinkedInSender(
    actor: OutreachActor,
    command: AttachClientLinkedInSenderCommand,
  ): Promise<AttachClientLinkedInSenderResult>;
  loadClientLinkedInSetup(
    actor: OutreachActor,
    scope: Readonly<{ companyId: string; roleId: string }>,
  ): Promise<ClientLinkedInSetup>;
  commandClientLinkedInInvitation(
    actor: OutreachActor,
    command: ClientLinkedInInvitationCommand,
  ): Promise<ClientLinkedInInvitationResult>;
  loadClientLinkedInInvitation(
    tokenHash: string,
  ): Promise<PublicClientLinkedInInvitation>;
  claimClientLinkedInAttempt(
    command: Readonly<{
      tokenHash: string;
      operation: "connect" | "pin" | "poll" | "reconnect";
      expectedAttemptId: string | null;
      expectedLockVersion: number;
    }>,
  ): Promise<ClientLinkedInClaimResult>;
  settleClientLinkedInAttempt(
    command: Readonly<{
      attemptId: string;
      claimToken: string;
      generation: number;
      observation: ClientLinkedInProviderObservation;
    }>,
  ): Promise<Readonly<{ outcome: "settled" | "stale" }>>;
}
