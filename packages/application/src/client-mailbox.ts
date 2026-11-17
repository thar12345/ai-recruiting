import type { OutreachActor } from "./outreach-sending.ts";
import type {
  MailboxOAuthPort,
  MailboxOAuthResult,
  MailboxOAuthSession,
  MailboxOAuthStatus,
} from "./mailbox-oauth-port.ts";

export type ClientMailboxStatus =
  "connected" | "disconnecting" | "disconnected";
export type ClientMailboxInvitationStatus =
  | "pending"
  | "connecting"
  | "connected"
  | "revoked"
  | "expired"
  | "failed"
  | "uncertain";
export type ClientMailboxCommand = Readonly<{
  action:
    | "invite"
    | "revoke"
    | "attach"
    | "assign"
    | "disconnect"
    | "resolve_remediation";
  companyId: string;
  roleId: string | null;
  resourceId: string | null;
  expectedLockVersion: number;
  idempotencyKey: string;
  correlationId: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  title?: string;
  tokenHash?: string;
  adminTokenHash?: string;
  followupPolicy?: "finish" | "stop";
  remediationResolution?: "account_removed" | "preexisting_account_retained";
}>;
export type ClientMailboxRefusal =
  | "actor_forbidden"
  | "invalid_request"
  | "not_found"
  | "state_conflict"
  | "idempotency_conflict"
  | "mailbox_in_use"
  | "provider_unavailable"
  | "address_in_use";
export type ClientMailboxCommandResult =
  | Readonly<{
      outcome: "accepted";
      resourceId: string;
      lockVersion: number;
      expiresAt: string | null;
    }>
  | Readonly<{ outcome: ClientMailboxRefusal }>;
export type ClientMailboxList =
  | Readonly<{
      outcome: "loaded";
      companyId: string;
      roleId: string | null;
      mailboxes: readonly Readonly<{
        id: string;
        email: string;
        roleId: string | null;
        roleTitle: string | null;
        lockVersion: number;
        status: ClientMailboxStatus;
      }>[];
      invitations: readonly Readonly<{
        id: string;
        email: string;
        expiresAt: string;
        status: ClientMailboxInvitationStatus;
        remediationRequired: boolean;
        lockVersion: number;
      }>[];
    }>
  | Readonly<{ outcome: "actor_forbidden" | "not_found" | "invalid_request" }>;
export type PublicClientMailboxInvitation =
  | Readonly<{
      outcome: "loaded";
      companyName: string;
      roleTitle: string | null;
      email: string;
      expiresAt: string;
      status: ClientMailboxInvitationStatus;
      authorizationUrl: string | null;
      remediationRequired: boolean;
    }>
  | Readonly<{ outcome: "unavailable" }>;
export type ClientMailboxRemediation =
  | Readonly<{
      outcome: "loaded";
      invitationId: string;
      lockVersion: number;
      entries: readonly Readonly<{
        sessionId: string;
        observedEmail: string | null;
        canResolve: boolean;
        reason:
          | "wrong_address"
          | "revoked"
          | "expired"
          | "ownership_conflict"
          | "connection_unconfirmed";
        createdAt: string;
        resolvedAt: string | null;
      }>[];
    }>
  | Readonly<{ outcome: "actor_forbidden" | "not_found" }>;
export interface ClientMailboxPort {
  loadClientMailboxRemediation(
    actor: OutreachActor,
    invitationId: string,
  ): Promise<ClientMailboxRemediation>;
  commandClientMailbox(
    actor: OutreachActor,
    command: ClientMailboxCommand,
  ): Promise<ClientMailboxCommandResult>;
  loadClientMailboxes(
    actor: OutreachActor,
    scope: Readonly<{ companyId: string; roleId: string | null }>,
  ): Promise<ClientMailboxList>;
  loadClientMailboxInvitation(
    tokenHash: string,
    kind: "connect" | "admin",
  ): Promise<PublicClientMailboxInvitation>;
  requestClientMailboxConnection(
    tokenHash: string,
  ): Promise<Readonly<{ outcome: "accepted" | "pending" | "unavailable" }>>;
}
export type ClientMailboxWorkClaim = Readonly<{
  id: string;
  claimToken: string;
  correlationId: string;
  operation: "initialize" | "poll" | "disconnect";
  providerConnectionId: string;
  providerWorkspaceId: string | null;
  email: string | null;
  sessionId: string | null;
}>;
export interface ClientMailboxDisconnectPort {
  disconnectMailbox(
    email: string,
    context: import("./mailbox-oauth-port.ts").MailboxOAuthContext,
  ): Promise<MailboxOAuthResult<Readonly<{ status: "disconnected" }>>>;
}
export type ClientMailboxProviderResult = MailboxOAuthResult<
  | MailboxOAuthSession
  | MailboxOAuthStatus
  | Readonly<{ status: "disconnected" }>
>;
export interface ClientMailboxWorkerPort {
  claimClientMailboxWork(): Promise<ClientMailboxWorkClaim | null>;
  settleClientMailboxWork(
    claim: ClientMailboxWorkClaim,
    result: ClientMailboxProviderResult,
  ): Promise<void>;
}
/** Terminal OAuth reads consume provider state. A claimed call is never reclaimed:
 * interruption or uncertainty requires a new consent session, not a blind retry. */
export async function processClientMailboxConnection(
  repository: ClientMailboxWorkerPort,
  provider: MailboxOAuthPort,
  disconnect: ClientMailboxDisconnectPort,
  now: () => Date = () => new Date(),
): Promise<Readonly<{ outcome: "idle" | "settled"; recordId: string | null }>> {
  const claim = await repository.claimClientMailboxWork();
  if (claim === null) return { outcome: "idle", recordId: null };
  if (claim.providerWorkspaceId === null) {
    await repository.settleClientMailboxWork(claim, {
      outcome: "rejected",
      errorCode: "provider_connection_unavailable",
      kind: "unauthorized",
      retryable: false,
      retryAfterMs: null,
    });
    return { outcome: "settled", recordId: claim.id };
  }
  const context = {
    providerWorkspaceId: claim.providerWorkspaceId,
    correlationId: claim.correlationId,
    deadline: new Date(now().getTime() + 10_000),
    idempotencyKey: claim.id,
    providerConnectionId: claim.providerConnectionId,
    reconciliationTag: claim.id,
  };
  let result: ClientMailboxProviderResult;
  try {
    result =
      claim.operation === "disconnect" && claim.email !== null
        ? await disconnect.disconnectMailbox(claim.email, context)
        : claim.operation === "initialize"
          ? await provider.initializeGoogle(context)
          : claim.sessionId !== null
            ? await provider.consumeStatus(
                { sessionId: claim.sessionId },
                context,
              )
            : { outcome: "ambiguous", reasonCode: "oauth_session_missing" };
  } catch {
    result = { outcome: "ambiguous", reasonCode: "oauth_result_unconfirmed" };
  }
  await repository.settleClientMailboxWork(claim, result);
  return { outcome: "settled", recordId: claim.id };
}
