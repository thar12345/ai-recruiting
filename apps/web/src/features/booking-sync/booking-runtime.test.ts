// @vitest-environment node
import { createHash, randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  create: vi.fn(),
  load: vi.fn(),
  abandoned: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.config,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.create }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: vi.fn(),
}));

import { createBookingSecretCipher } from "@provena/integrations/booking-sync/ingress";
import { googleCalendarCallbackPath } from "@provena/integrations/google-calendar/ingress";

import { bookingOAuthReturns } from "./booking-oauth-return";
import { loadPublicBookingInvitationData } from "./booking-sync-data";
import {
  loadBookingWebRuntimes,
  offeredBookingProviders,
} from "./booking-runtime.server";

const key = randomBytes(32).toString("base64");
const base = {
  appOrigin: "https://app.example.test",
  databaseUrl: "postgresql://test-only",
};
const token = "x".repeat(43);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.create.mockReturnValue({
    loadBookingInvitation: mocks.load,
    loadAbandonedBookingOAuth: mocks.abandoned,
    close: vi.fn().mockResolvedValue(undefined),
  });
});

describe("booking provider runtimes", () => {
  it("offers nothing without cal.com's encryption key or readable config", () => {
    mocks.config.mockReturnValue(base);
    expect(loadBookingWebRuntimes()).toEqual({});
    mocks.config.mockReturnValue({
      ...base,
      calcomTokenEncryptionKey: "short",
    });
    expect(loadBookingWebRuntimes()).toEqual({});
    mocks.config.mockImplementation(() => {
      throw new Error("config");
    });
    expect(loadBookingWebRuntimes()).toEqual({});
  });

  it("offers cal.com's pasted key alone until the OAuth pair is set", () => {
    mocks.config.mockReturnValue({ ...base, calcomTokenEncryptionKey: key });
    const keyOnly = loadBookingWebRuntimes();
    expect(Object.keys(keyOnly)).toEqual(["calcom"]);
    expect(keyOnly.calcom).toMatchObject({
      provider: "calcom",
      apiKey: true,
      oauth: null,
    });
    mocks.config.mockReturnValue({
      ...base,
      calcomTokenEncryptionKey: key,
      calcomOAuth: { clientId: "client", clientSecret: "secret" },
    });
    const withOAuth = loadBookingWebRuntimes().calcom;
    expect(withOAuth?.oauth?.redirectUri).toBe(
      "https://app.example.test/connect/calcom/callback",
    );
    expect(
      new URL(
        withOAuth?.oauth?.authorizationUrl("s".repeat(43), "v".repeat(43)) ??
          "",
      ),
    ).toMatchObject({ origin: "https://app.cal.com" });
    // cal.com's confidential grant refuses a PKCE challenge, so the verifier
    // never reaches its consent URL.
    const consent = new URL(
      withOAuth?.oauth?.authorizationUrl("s".repeat(43), "v".repeat(43)) ?? "",
    );
    expect(consent.searchParams.get("code_challenge")).toBeNull();
    expect(consent.href).not.toContain("v".repeat(43));
  });

  it("offers Google Calendar only with its encryption key and its OAuth pair", () => {
    const pair = { clientId: "google-client.test", clientSecret: "fake" };
    for (const partial of [
      { googleCalendarTokenEncryptionKey: key },
      { googleCalendarOAuth: pair },
    ]) {
      mocks.config.mockReturnValue({ ...base, ...partial });
      expect(loadBookingWebRuntimes()).toEqual({});
    }
    mocks.config.mockReturnValue({
      ...base,
      googleCalendarTokenEncryptionKey: "short",
      googleCalendarOAuth: pair,
    });
    expect(loadBookingWebRuntimes()).toEqual({});
    mocks.config.mockReturnValue({
      ...base,
      googleCalendarTokenEncryptionKey: key,
      googleCalendarOAuth: pair,
    });
    const google = loadBookingWebRuntimes().google_calendar;
    expect(google).toMatchObject({
      provider: "google_calendar",
      apiKey: false,
    });
    expect(google?.cipher.provider).toBe("google_calendar");
    expect(google?.oauth?.redirectUri).toBe(
      `https://app.example.test${googleCalendarCallbackPath}`,
    );
  });

  it("sends Google the S256 challenge of the stored verifier, never the verifier", () => {
    mocks.config.mockReturnValue({
      ...base,
      googleCalendarTokenEncryptionKey: key,
      googleCalendarOAuth: {
        clientId: "google-client.test",
        clientSecret: "x",
      },
    });
    const verifier = randomBytes(32).toString("base64url");
    const consent = new URL(
      loadBookingWebRuntimes().google_calendar?.oauth?.authorizationUrl(
        "s".repeat(43),
        verifier,
      ) ?? "",
    );
    expect(consent.origin).toBe("https://accounts.google.com");
    expect(consent.searchParams.get("code_challenge")).toBe(
      createHash("sha256").update(verifier).digest("base64url"),
    );
    expect(consent.searchParams.get("code_challenge_method")).toBe("S256");
    expect(consent.searchParams.get("state")).toBe("s".repeat(43));
    expect(consent.searchParams.get("client_id")).toBe("google-client.test");
    expect(consent.searchParams.get("redirect_uri")).toBe(
      `https://app.example.test${googleCalendarCallbackPath}`,
    );
    expect(consent.href).not.toContain(verifier);
    expect(consent.href).not.toContain("client_secret");
  });

  it("encrypts under the provider's own key", () => {
    mocks.config.mockReturnValue({ ...base, calcomTokenEncryptionKey: key });
    const cipher = loadBookingWebRuntimes().calcom?.cipher;
    expect(cipher?.provider).toBe("calcom");
    const envelope = cipher?.encrypt("api_key", "cal_secret") ?? "";
    expect(
      createBookingSecretCipher("calcom", [{ version: 1, key }]).decrypt(
        "api_key",
        envelope,
      ),
    ).toBe("cal_secret");
    expect(
      createBookingSecretCipher("calcom", [
        { version: 1, key: randomBytes(32).toString("base64") },
      ]).decrypt("api_key", envelope),
    ).toBeNull();
  });

  it("offers Calendly only with its key and OAuth pair, never by API key", () => {
    mocks.config.mockReturnValue({ ...base, calendlyTokenEncryptionKey: key });
    expect(loadBookingWebRuntimes()).toEqual({});
    mocks.config.mockReturnValue({
      ...base,
      calendlyOAuth: { clientId: "client", clientSecret: "secret" },
    });
    expect(loadBookingWebRuntimes()).toEqual({});
    mocks.config.mockReturnValue({
      ...base,
      calendlyTokenEncryptionKey: "short",
      calendlyOAuth: { clientId: "client", clientSecret: "secret" },
    });
    expect(loadBookingWebRuntimes()).toEqual({});
    mocks.config.mockReturnValue({
      ...base,
      calendlyTokenEncryptionKey: key,
      calendlyOAuth: { clientId: "calendly-client", clientSecret: "secret" },
    });
    const runtimes = loadBookingWebRuntimes();
    expect(Object.keys(runtimes)).toEqual(["calendly"]);
    expect(runtimes.calendly).toMatchObject({
      provider: "calendly",
      apiKey: false,
    });
    expect(runtimes.calendly?.oauth?.redirectUri).toBe(
      "https://app.example.test/connect/calendly/callback",
    );
  });

  it("sends Calendly an S256 challenge of the verifier and the four scopes", () => {
    mocks.config.mockReturnValue({
      ...base,
      calendlyTokenEncryptionKey: key,
      calendlyOAuth: { clientId: "calendly-client", clientSecret: "secret" },
    });
    const state = "s".repeat(43);
    const verifier = randomBytes(32).toString("base64url");
    const consent = new URL(
      loadBookingWebRuntimes().calendly?.oauth?.authorizationUrl(
        state,
        verifier,
      ) ?? "",
    );
    expect(consent.origin).toBe("https://auth.calendly.com");
    expect(consent.pathname).toBe("/oauth/authorize");
    expect(Object.fromEntries(consent.searchParams)).toEqual({
      client_id: "calendly-client",
      response_type: "code",
      redirect_uri: "https://app.example.test/connect/calendly/callback",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      state,
      scope: "scheduled_events:read webhooks:read webhooks:write users:read",
    });
    // The verifier and the client secret never leave the server.
    expect(consent.href).not.toContain(verifier);
    expect(consent.href).not.toContain("secret");
  });

  it("returns Calendly's sign-in to its own callback with a cookie scoped to it", () => {
    expect(bookingOAuthReturns.calendly).toEqual({
      callbackPath: "/connect/calendly/callback",
      cookie: "provena_calendly_connect",
      legacyCookiePaths: [],
    });
    expect(bookingOAuthReturns.calendly?.cookie).not.toBe(
      bookingOAuthReturns.calcom?.cookie,
    );
  });

  it("lists offered providers in a stable order", () => {
    mocks.config.mockReturnValue({ ...base, calcomTokenEncryptionKey: key });
    expect(
      offeredBookingProviders(loadBookingWebRuntimes()).map(
        (runtime) => runtime.provider,
      ),
    ).toEqual(["calcom"]);
    mocks.config.mockReturnValue({
      ...base,
      calendlyTokenEncryptionKey: key,
      calendlyOAuth: { clientId: "client", clientSecret: "secret" },
      calcomTokenEncryptionKey: randomBytes(32).toString("base64"),
    });
    const both = loadBookingWebRuntimes();
    expect(
      offeredBookingProviders(both).map((runtime) => runtime.provider),
    ).toEqual(["calcom", "calendly"]);
    // Each provider encrypts under its own key.
    const envelope =
      both.calendly?.cipher.encrypt("pkce_verifier", "v".repeat(43)) ?? "";
    expect(both.calcom?.cipher.decrypt("pkce_verifier", envelope)).toBeNull();
    expect(both.calendly?.cipher.decrypt("pkce_verifier", envelope)).toBe(
      "v".repeat(43),
    );
    mocks.config.mockReturnValue({
      ...base,
      googleCalendarTokenEncryptionKey: key,
      googleCalendarOAuth: {
        clientId: "google-client.test",
        clientSecret: "x",
      },
      calcomTokenEncryptionKey: key,
    });
    expect(
      offeredBookingProviders(loadBookingWebRuntimes()).map(
        (runtime) => runtime.provider,
      ),
    ).toEqual(["calcom", "google_calendar"]);
  });
});

describe("the hiring manager's link data", () => {
  it("offers only configured providers and refuses when none is", async () => {
    mocks.config.mockReturnValue({ ...base, calcomTokenEncryptionKey: key });
    mocks.load.mockResolvedValue({ outcome: "loaded", liveProvider: null });
    await expect(loadPublicBookingInvitationData(token)).resolves.toMatchObject(
      {
        status: "ready",
        providers: [{ provider: "calcom", oauth: false, apiKey: true }],
      },
    );
    mocks.config.mockReturnValue({
      ...base,
      googleCalendarTokenEncryptionKey: key,
      googleCalendarOAuth: {
        clientId: "google-client.test",
        clientSecret: "x",
      },
    });
    await expect(loadPublicBookingInvitationData(token)).resolves.toMatchObject(
      {
        status: "ready",
        providers: [
          { provider: "google_calendar", oauth: true, apiKey: false },
        ],
      },
    );
    mocks.config.mockReturnValue(base);
    await expect(loadPublicBookingInvitationData(token)).resolves.toEqual({
      status: "unavailable",
    });
    await expect(loadPublicBookingInvitationData("short")).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.load).toHaveBeenCalledTimes(2);
  });

  it("reads an abandoned sign-in only while the link can still connect", async () => {
    mocks.config.mockReturnValue({
      ...base,
      googleCalendarTokenEncryptionKey: key,
      googleCalendarOAuth: {
        clientId: "google-client.test",
        clientSecret: "x",
      },
    });
    mocks.abandoned.mockResolvedValue("google_calendar");
    for (const status of ["pending", "failed"]) {
      mocks.load.mockResolvedValueOnce({ outcome: "loaded", status });
      await expect(
        loadPublicBookingInvitationData(token),
      ).resolves.toMatchObject({
        status: "ready",
        oauthAbandonedProvider: "google_calendar",
      });
    }
    expect(mocks.abandoned).toHaveBeenCalledTimes(2);
    expect(mocks.abandoned).toHaveBeenCalledWith(mocks.load.mock.calls[0]?.[0]);
    for (const status of ["connecting", "connected", "disconnected"]) {
      mocks.load.mockResolvedValueOnce({ outcome: "loaded", status });
      await expect(
        loadPublicBookingInvitationData(token),
      ).resolves.toMatchObject({ oauthAbandonedProvider: null });
    }
    expect(mocks.abandoned).toHaveBeenCalledTimes(2);
    mocks.load.mockResolvedValueOnce({ outcome: "loaded", status: "pending" });
    mocks.abandoned.mockRejectedValueOnce(new Error("database_unavailable"));
    await expect(loadPublicBookingInvitationData(token)).resolves.toMatchObject(
      { status: "ready", oauthAbandonedProvider: null },
    );
  });
});
