import type {
  CalcomApiPort,
  CalcomApiResult,
  CalcomProfile,
  CalcomSecretCipher,
  CalcomSecretPurpose,
  CalcomTokens,
  CalcomWebhook,
} from "@provena/application";

type FakeAccount = {
  profile: CalcomProfile;
  webhooks: Map<string, CalcomWebhook & { secret: string }>;
};

type FakeOperation = keyof CalcomApiPort;

/**
 * An in-memory cal.com. Credentials are API keys or access tokens it issued;
 * anything else is refused exactly as cal.com refuses a revoked key.
 */
export class FakeCalcomApi implements CalcomApiPort {
  readonly calls: FakeOperation[] = [];
  private readonly accounts = new Map<string, FakeAccount>();
  private readonly codes = new Map<string, string>();
  private readonly refreshTokens = new Map<string, string>();
  private readonly failures = new Map<
    FakeOperation,
    Exclude<CalcomApiResult<unknown>, { outcome: "ok" }>
  >();
  private nextWebhookId = 1;

  addAccount(credential: string, profile: CalcomProfile): void {
    this.accounts.set(credential, { profile, webhooks: new Map() });
  }

  /** An OAuth code that exchanges once for `accessToken` on `credential`'s account. */
  addAuthorizationCode(code: string, credential: string): void {
    this.codes.set(code, credential);
  }

  revoke(credential: string): void {
    this.accounts.delete(credential);
  }

  failNext(
    operation: FakeOperation,
    result: Exclude<CalcomApiResult<unknown>, { outcome: "ok" }>,
  ): void {
    this.failures.set(operation, result);
  }

  webhooksFor(
    credential: string,
  ): readonly (CalcomWebhook & { secret: string })[] {
    return [...(this.accounts.get(credential)?.webhooks.values() ?? [])];
  }

  private failure<T>(operation: FakeOperation): CalcomApiResult<T> | null {
    this.calls.push(operation);
    const failure = this.failures.get(operation);
    if (failure === undefined) return null;
    this.failures.delete(operation);
    return failure;
  }

  private account(credential: string): FakeAccount | null {
    return this.accounts.get(credential) ?? null;
  }

  async exchangeAuthorizationCode(
    code: string,
  ): Promise<CalcomApiResult<CalcomTokens>> {
    const failed = this.failure<CalcomTokens>("exchangeAuthorizationCode");
    if (failed !== null) return failed;
    const credential = this.codes.get(code);
    this.codes.delete(code);
    if (credential === undefined) return { outcome: "unauthorized" };
    const refreshToken = `refresh-${credential}`;
    this.refreshTokens.set(refreshToken, credential);
    return {
      outcome: "ok",
      value: { accessToken: credential, refreshToken, expiresAt: null },
    };
  }

  async refreshAccessToken(
    refreshToken: string,
  ): Promise<CalcomApiResult<CalcomTokens>> {
    const failed = this.failure<CalcomTokens>("refreshAccessToken");
    if (failed !== null) return failed;
    const credential = this.refreshTokens.get(refreshToken);
    if (credential === undefined || !this.accounts.has(credential))
      return { outcome: "unauthorized" };
    return {
      outcome: "ok",
      value: { accessToken: credential, refreshToken, expiresAt: null },
    };
  }

  async getProfile(
    accessToken: string,
  ): Promise<CalcomApiResult<CalcomProfile>> {
    const failed = this.failure<CalcomProfile>("getProfile");
    if (failed !== null) return failed;
    const account = this.account(accessToken);
    return account === null
      ? { outcome: "unauthorized" }
      : { outcome: "ok", value: account.profile };
  }

  async listWebhooks(
    accessToken: string,
  ): Promise<CalcomApiResult<readonly CalcomWebhook[]>> {
    const failed = this.failure<readonly CalcomWebhook[]>("listWebhooks");
    if (failed !== null) return failed;
    const account = this.account(accessToken);
    if (account === null) return { outcome: "unauthorized" };
    return {
      outcome: "ok",
      value: [...account.webhooks.values()].map(({ id, subscriberUrl }) => ({
        id,
        subscriberUrl,
      })),
    };
  }

  async createWebhook(
    accessToken: string,
    webhook: Readonly<{ subscriberUrl: string; secret: string }>,
  ): Promise<CalcomApiResult<Readonly<{ id: string }>>> {
    const failed = this.failure<Readonly<{ id: string }>>("createWebhook");
    if (failed !== null) return failed;
    const account = this.account(accessToken);
    if (account === null) return { outcome: "unauthorized" };
    const id = String(this.nextWebhookId++);
    account.webhooks.set(id, { id, ...webhook });
    return { outcome: "ok", value: { id } };
  }

  async deleteWebhook(
    accessToken: string,
    webhookId: string,
  ): Promise<CalcomApiResult<null>> {
    const failed = this.failure<null>("deleteWebhook");
    if (failed !== null) return failed;
    const account = this.account(accessToken);
    if (account === null) return { outcome: "unauthorized" };
    account.webhooks.delete(webhookId);
    return { outcome: "ok", value: null };
  }
}

/** A reversible stand-in for the AES-GCM cipher with the envelope's shape. */
export const fakeCalcomSecretCipher: CalcomSecretCipher = Object.freeze({
  encrypt(purpose: CalcomSecretPurpose, plaintext: string): string {
    const body = Buffer.from(
      `fake-envelope-v1:${purpose}:${plaintext}`,
      "utf8",
    ).toString("base64url");
    return `v1.1.${"A".repeat(16)}.${body}`;
  },
  decrypt(purpose: CalcomSecretPurpose, envelope: string): string | null {
    const body = /^v1\.1\.A{16}\.([A-Za-z0-9_-]+)$/u.exec(envelope)?.[1];
    if (body === undefined) return null;
    const text = Buffer.from(body, "base64url").toString("utf8");
    const prefix = `fake-envelope-v1:${purpose}:`;
    return text.startsWith(prefix) ? text.slice(prefix.length) : null;
  },
});
