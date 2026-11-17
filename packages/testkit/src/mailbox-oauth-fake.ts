import type {
  MailboxOAuthPort,
  MailboxOAuthResult,
  MailboxOAuthSession,
  MailboxOAuthStatus,
  ProviderCallContext,
} from "@provena/application";

/** No default success: each result, including a consumable status, is scripted. */
export class FakeMailboxOAuth implements MailboxOAuthPort {
  readonly calls: Readonly<{
    correlationId: string;
    method: "initialize_google_oauth" | "consume_oauth_status";
  }>[] = [];
  readonly #initializations: MailboxOAuthResult<MailboxOAuthSession>[] = [];
  readonly #statuses = new Map<
    string,
    MailboxOAuthResult<MailboxOAuthStatus>[]
  >();

  scriptInitialize(
    ...results: MailboxOAuthResult<MailboxOAuthSession>[]
  ): void {
    this.#initializations.push(...results);
  }

  scriptStatus(
    sessionId: string,
    ...results: MailboxOAuthResult<MailboxOAuthStatus>[]
  ): void {
    const queue = this.#statuses.get(sessionId) ?? [];
    queue.push(...results);
    this.#statuses.set(sessionId, queue);
  }

  initializeGoogle(
    context: ProviderCallContext,
  ): Promise<MailboxOAuthResult<MailboxOAuthSession>> {
    this.calls.push({
      correlationId: context.correlationId,
      method: "initialize_google_oauth",
    });
    return Promise.resolve(
      this.#initializations.shift() ??
        Object.freeze({
          errorCode: "provider_not_configured",
          kind: "unauthorized",
          outcome: "rejected",
          retryAfterMs: null,
          retryable: false,
        }),
    );
  }

  consumeStatus(
    { sessionId }: Readonly<{ sessionId: string }>,
    context: ProviderCallContext,
  ): Promise<MailboxOAuthResult<MailboxOAuthStatus>> {
    this.calls.push({
      correlationId: context.correlationId,
      method: "consume_oauth_status",
    });
    return Promise.resolve(
      this.#statuses.get(sessionId)?.shift() ??
        Object.freeze({
          outcome: "ambiguous",
          reasonCode: "oauth_result_unconfirmed",
        }),
    );
  }
}
