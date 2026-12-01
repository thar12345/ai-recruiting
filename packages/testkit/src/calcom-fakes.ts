import type { CalcomBookingProjection } from "@provena/contracts";
import type {
  CalcomApiPort,
  CalcomBookingPage,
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
  bookings: CalcomBookingProjection[];
};

/**
 * cal.com refuses attendee addresses it cannot deliver to; the 25 Nov test
 * booking was refused for example.com. The fake refuses the same reserved
 * domains so a story cannot pass on an address the real booking page rejects.
 * Synthetic `.test` addresses stay bookable because fixtures must never name a
 * deliverable inbox.
 */
const refusedAttendeeDomains = new Set([
  "example.com",
  "example.net",
  "example.org",
]);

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
    this.accounts.set(credential, {
      profile,
      webhooks: new Map(),
      bookings: [],
    });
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

  /** Records a booking as cal.com would, refusing undeliverable attendees. */
  book(credential: string, booking: CalcomBookingProjection): void {
    const account = this.accounts.get(credential);
    if (account === undefined) throw new Error("calcom_account_missing");
    for (const email of booking.attendeeEmails) {
      const domain = email.split("@")[1]?.toLowerCase() ?? "";
      if (refusedAttendeeDomains.has(domain))
        throw new Error("calcom_email_refused");
    }
    account.bookings = account.bookings.filter(
      (item) => item.uid !== booking.uid,
    );
    account.bookings.push(booking);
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
    if (credential === undefined)
      return { outcome: "unauthorized", status: 401 };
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
      return { outcome: "unauthorized", status: 401 };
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
      ? { outcome: "unauthorized", status: 401 }
      : { outcome: "ok", value: account.profile };
  }

  async listWebhooks(
    accessToken: string,
  ): Promise<CalcomApiResult<readonly CalcomWebhook[]>> {
    const failed = this.failure<readonly CalcomWebhook[]>("listWebhooks");
    if (failed !== null) return failed;
    const account = this.account(accessToken);
    if (account === null) return { outcome: "unauthorized", status: 401 };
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
    if (account === null) return { outcome: "unauthorized", status: 401 };
    const id = String(this.nextWebhookId++);
    account.webhooks.set(id, { id, ...webhook });
    return { outcome: "ok", value: { id } };
  }

  async listBookings(
    accessToken: string,
    query: Readonly<{ updatedSince: string; page: number }>,
  ): Promise<CalcomApiResult<CalcomBookingPage>> {
    const failed = this.failure<CalcomBookingPage>("listBookings");
    if (failed !== null) return failed;
    const account = this.account(accessToken);
    if (account === null) return { outcome: "unauthorized", status: 401 };
    const since = Date.parse(query.updatedSince);
    const updated = (booking: CalcomBookingProjection) =>
      booking.providerUpdatedAt === null
        ? 0
        : Date.parse(booking.providerUpdatedAt);
    const matching = account.bookings
      .filter((booking) => updated(booking) >= since)
      .sort((a, b) => updated(a) - updated(b));
    const pageSize = 2;
    return {
      outcome: "ok",
      value: {
        bookings: matching.slice(
          query.page * pageSize,
          (query.page + 1) * pageSize,
        ),
        hasMore: matching.length > (query.page + 1) * pageSize,
      },
    };
  }

  async deleteWebhook(
    accessToken: string,
    webhookId: string,
  ): Promise<CalcomApiResult<null>> {
    const failed = this.failure<null>("deleteWebhook");
    if (failed !== null) return failed;
    const account = this.account(accessToken);
    if (account === null) return { outcome: "unauthorized", status: 401 };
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
