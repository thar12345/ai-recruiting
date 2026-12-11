// @vitest-environment node
import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  create: vi.fn(),
  load: vi.fn(),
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

  it("lists offered providers in a stable order", () => {
    mocks.config.mockReturnValue({ ...base, calcomTokenEncryptionKey: key });
    expect(
      offeredBookingProviders(loadBookingWebRuntimes()).map(
        (runtime) => runtime.provider,
      ),
    ).toEqual(["calcom"]);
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
    mocks.config.mockReturnValue(base);
    await expect(loadPublicBookingInvitationData(token)).resolves.toEqual({
      status: "unavailable",
    });
    await expect(loadPublicBookingInvitationData("short")).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.load).toHaveBeenCalledTimes(1);
  });
});
