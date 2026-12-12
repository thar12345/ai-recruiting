import type {
  ProviderCallContext,
  ProviderCallOutcome,
} from "./outreach-ports.ts";

export type MailboxOAuthContext = ProviderCallContext &
  Readonly<{
    providerWorkspaceId: string;
  }>;

export type MailboxOAuthSession = Readonly<{
  authorizationUrl: string;
  expiresAt: Date;
  sessionId: string;
}>;

export type MailboxOAuthFailureReason =
  "access_denied" | "account_exists" | "expired" | "provider_error" | "unknown";

export type MailboxOAuthStatus =
  | Readonly<{ status: "pending" | "expired" }>
  | Readonly<{ email: string; status: "connected" }>
  | Readonly<{ reason: MailboxOAuthFailureReason; status: "failed" }>;

export type MailboxOAuthResult<T> =
  | Readonly<{ outcome: "accepted"; value: T }>
  | Extract<ProviderCallOutcome, { outcome: "ambiguous" }>
  | (Extract<ProviderCallOutcome, { outcome: "rejected" }> &
      Readonly<{ retryAfterMs: number | null }>);

/**
 * Both calls require durable admission. Status consumption has one owner:
 * Instantly deletes a terminal result after returning it once. Persist the
 * result privately before exposing success; never retry an ambiguous result
 * blindly or put session identifiers, URLs or addresses in job step results.
 * Connection alone does not establish mailbox ownership or sending readiness.
 */
export interface MailboxOAuthPort {
  initializeGoogle(
    context: MailboxOAuthContext,
  ): Promise<MailboxOAuthResult<MailboxOAuthSession>>;
  consumeStatus(
    input: Readonly<{ sessionId: string }>,
    context: MailboxOAuthContext,
  ): Promise<MailboxOAuthResult<MailboxOAuthStatus>>;
}
