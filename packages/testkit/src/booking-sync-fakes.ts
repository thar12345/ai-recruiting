import {
  meetingBookingChangeSchema,
  type BookingProvider,
  type MeetingBookingChange,
} from "@provena/contracts";
import type {
  BookingChangePage,
  BookingChangeQuery,
  BookingCursorInvalid,
  BookingCredential,
  BookingProviderAdapter,
  BookingProviderProfile,
  BookingProviderResult,
  BookingSecretCipher,
  BookingSecretPurpose,
  BookingSubscription,
  BookingSubscriptionRequest,
  BookingTokens,
  StoredBookingSubscription,
} from "@provena/application";

/** Like cal.com, the fake offers no token revocation and adds a subscription
 * beside any earlier one. */
export type FakeBookingOperation = Exclude<
  keyof BookingProviderAdapter,
  "provider" | "projectPayload" | "revokeTokens" | "setupRemovesSubscription"
>;

type OperationResult<K extends FakeBookingOperation> = Awaited<
  ReturnType<BookingProviderAdapter[K]>
>;

type ScriptedResults = { [K in FakeBookingOperation]: OperationResult<K>[] };

export type FakeBookingSubscription = Readonly<{
  id: string;
  callbackUrl: string;
  secret: string;
}>;

type FakeAccount = {
  profile: BookingProviderProfile;
  subscriptions: Map<string, FakeBookingSubscription>;
  changes: MeetingBookingChange[];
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

const fakePageSize = 2;

/**
 * An in-memory booking provider that behaves like the cal.com adapter:
 * credentials are API keys or access tokens it issued, and anything else is
 * refused as a revoked key is. `script` queues an exact result for the next
 * call of one method. `calls` records method names only, never a credential.
 */
export class FakeBookingProviderAdapter implements BookingProviderAdapter {
  readonly calls: FakeBookingOperation[] = [];
  private readonly accounts = new Map<string, FakeAccount>();
  private readonly codes = new Map<string, string>();
  private readonly refreshTokenOwners = new Map<string, string>();
  private readonly scripted: ScriptedResults = {
    obtainTokens: [],
    refreshTokens: [],
    readProfile: [],
    createSubscription: [],
    checkSubscription: [],
    deleteSubscription: [],
    listChanges: [],
  };
  private nextSubscriptionId = 1;

  constructor(readonly provider: BookingProvider = "calcom") {}

  addAccount(credential: string, profile: BookingProviderProfile): void {
    this.accounts.set(credential, {
      profile,
      subscriptions: new Map(),
      changes: [],
    });
  }

  /** A one-time OAuth code that exchanges for `credential`'s account. */
  addAuthorizationCode(code: string, credential: string): void {
    this.codes.set(code, credential);
  }

  revoke(credential: string): void {
    this.accounts.delete(credential);
  }

  script<K extends FakeBookingOperation>(
    operation: K,
    result: OperationResult<K>,
  ): void {
    this.scripted[operation].push(result);
  }

  /** Records a booking change as the provider would, refusing undeliverable attendees. */
  book(credential: string, change: MeetingBookingChange): void {
    const account = this.accounts.get(credential);
    if (account === undefined) throw new Error("booking_account_missing");
    if ("attendeeEmails" in change)
      for (const email of change.attendeeEmails) {
        const domain = email.split("@")[1]?.toLowerCase() ?? "";
        if (refusedAttendeeDomains.has(domain))
          throw new Error("booking_email_refused");
      }
    account.changes = account.changes.filter((item) => item.uid !== change.uid);
    account.changes.push(change);
  }

  subscriptionsFor(credential: string): readonly FakeBookingSubscription[] {
    return [...(this.accounts.get(credential)?.subscriptions.values() ?? [])];
  }

  private next<K extends FakeBookingOperation>(
    operation: K,
  ): OperationResult<K> | null {
    this.calls.push(operation);
    return this.scripted[operation].shift() ?? null;
  }

  private account(credential: string): FakeAccount | null {
    return this.accounts.get(credential) ?? null;
  }

  async obtainTokens(
    credential: BookingCredential,
  ): Promise<BookingProviderResult<BookingTokens>> {
    const scripted = this.next("obtainTokens");
    if (scripted !== null) return scripted;
    if (credential.kind === "api_key")
      return {
        outcome: "ok",
        value: {
          accessToken: credential.apiKey,
          refreshToken: null,
          expiresAt: null,
        },
      };
    const owner = this.codes.get(credential.code);
    this.codes.delete(credential.code);
    if (owner === undefined) return { outcome: "unauthorized", status: 401 };
    const refreshToken = `refresh-${owner}`;
    this.refreshTokenOwners.set(refreshToken, owner);
    return {
      outcome: "ok",
      value: { accessToken: owner, refreshToken, expiresAt: null },
    };
  }

  async refreshTokens(
    refreshToken: string,
  ): Promise<BookingProviderResult<BookingTokens>> {
    const scripted = this.next("refreshTokens");
    if (scripted !== null) return scripted;
    const owner = this.refreshTokenOwners.get(refreshToken);
    if (owner === undefined || !this.accounts.has(owner))
      return { outcome: "unauthorized", status: 401 };
    return {
      outcome: "ok",
      value: { accessToken: owner, refreshToken, expiresAt: null },
    };
  }

  async readProfile(
    accessToken: string,
  ): Promise<BookingProviderResult<BookingProviderProfile>> {
    const scripted = this.next("readProfile");
    if (scripted !== null) return scripted;
    const account = this.account(accessToken);
    return account === null
      ? { outcome: "unauthorized", status: 401 }
      : { outcome: "ok", value: account.profile };
  }

  async createSubscription(
    accessToken: string,
    request: BookingSubscriptionRequest,
  ): Promise<BookingProviderResult<BookingSubscription>> {
    const scripted = this.next("createSubscription");
    if (scripted !== null) return scripted;
    const account = this.account(accessToken);
    if (account === null)
      return {
        outcome: "unauthorized",
        status: 401,
        step:
          request.authKind === "api_key" ? "webhook_list" : "webhook_create",
      };
    if (request.authKind === "api_key")
      for (const [id, subscription] of account.subscriptions)
        if (subscription.callbackUrl === request.callbackUrl)
          account.subscriptions.delete(id);
    const id = String(this.nextSubscriptionId++);
    account.subscriptions.set(id, {
      id,
      callbackUrl: request.callbackUrl,
      secret: request.secret,
    });
    return {
      outcome: "ok",
      value: { id, creator: null, resourceId: null, expiresAt: null },
    };
  }

  async checkSubscription(
    accessToken: string,
    subscription: StoredBookingSubscription,
  ): Promise<BookingProviderResult<"active" | "missing" | "unknown">> {
    const scripted = this.next("checkSubscription");
    if (scripted !== null) return scripted;
    if (subscription.authKind === "oauth")
      return { outcome: "ok", value: "unknown" };
    const account = this.account(accessToken);
    if (account === null) return { outcome: "unauthorized", status: 401 };
    const active = [...account.subscriptions.values()].some(
      (item) =>
        item.id === subscription.id ||
        item.callbackUrl === subscription.callbackUrl,
    );
    return { outcome: "ok", value: active ? "active" : "missing" };
  }

  async deleteSubscription(
    accessToken: string,
    subscription: StoredBookingSubscription,
  ): Promise<BookingProviderResult<null>> {
    const scripted = this.next("deleteSubscription");
    if (scripted !== null) return scripted;
    const account = this.account(accessToken);
    if (account === null) return { outcome: "unauthorized", status: 401 };
    for (const [id, item] of account.subscriptions)
      if (
        id === subscription.id ||
        (subscription.authKind === "api_key" &&
          item.callbackUrl === subscription.callbackUrl)
      )
        account.subscriptions.delete(id);
    return { outcome: "ok", value: null };
  }

  /**
   * Changes updated at or after the cursor (or, without one, the window
   * start), oldest first, two to a page; like cal.com it issues no cursor. A
   * tombstone has no update time, so it is listed on every read. Script
   * `cursor_invalid` to stand in for a provider that refuses a stale cursor.
   */
  async listChanges(
    accessToken: string,
    query: BookingChangeQuery,
  ): Promise<BookingProviderResult<BookingChangePage> | BookingCursorInvalid> {
    const scripted = this.next("listChanges");
    if (scripted !== null) return scripted;
    const account = this.account(accessToken);
    if (account === null) return { outcome: "unauthorized", status: 401 };
    const page = Number(query.pageToken ?? "0");
    if (!Number.isInteger(page) || page < 0)
      return {
        outcome: "failed",
        errorCode: `${this.provider}_page_token_invalid`,
        retryable: false,
      };
    const since = Date.parse(query.cursor ?? query.windowStart);
    const updated = (change: MeetingBookingChange) =>
      "providerUpdatedAt" in change && change.providerUpdatedAt !== null
        ? Date.parse(change.providerUpdatedAt)
        : Number.POSITIVE_INFINITY;
    const matching = account.changes
      .filter((change) => updated(change) >= since)
      .sort((a, b) =>
        updated(a) === updated(b) ? 0 : updated(a) - updated(b),
      );
    const end = (page + 1) * fakePageSize;
    return {
      outcome: "ok",
      value: {
        changes: matching.slice(page * fakePageSize, end),
        nextPageToken: matching.length > end ? String(page + 1) : null,
        nextCursor: null,
      },
    };
  }

  /** Reads a body already in the common shape, as a fixture writes it. */
  projectPayload(payload: unknown): MeetingBookingChange | null {
    const parsed = meetingBookingChangeSchema.safeParse(payload);
    return parsed.success ? parsed.data : null;
  }
}

/**
 * A deterministic, reversible stand-in for one provider's AES-GCM cipher, with
 * the real envelope's shape. Provider and purpose are both bound, so an
 * envelope opens only under the same provider and purpose, as the real one.
 */
export function createFakeBookingSecretCipher(
  provider: BookingProvider = "calcom",
): BookingSecretCipher {
  const prefix = (purpose: BookingSecretPurpose) =>
    `fake-envelope-v1:${provider}:${purpose}:`;
  return Object.freeze({
    provider,
    encrypt(purpose: BookingSecretPurpose, plaintext: string): string {
      const body = Buffer.from(`${prefix(purpose)}${plaintext}`, "utf8");
      return `v1.1.${"A".repeat(16)}.${body.toString("base64url")}`;
    },
    decrypt(purpose: BookingSecretPurpose, envelope: string): string | null {
      const body = /^v1\.1\.A{16}\.([A-Za-z0-9_-]+)$/u.exec(envelope)?.[1];
      if (body === undefined) return null;
      const text = Buffer.from(body, "base64url").toString("utf8");
      return text.startsWith(prefix(purpose))
        ? text.slice(prefix(purpose).length)
        : null;
    },
  });
}
