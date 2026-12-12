// @vitest-environment node
import { createHash, randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  config: vi.fn(),
  create: vi.fn(),
  close: vi.fn(),
  invite: vi.fn(),
  disconnect: vi.fn(),
  submit: vi.fn(),
  begin: vi.fn(),
  publicDisconnect: vi.fn(),
  loadInvitation: vi.fn(),
  resolve: vi.fn(),
  revalidate: vi.fn(),
  wake: vi.fn(),
  redirect: vi.fn(),
  cookieSet: vi.fn(),
  runtimes: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.actor,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.config,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.create }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: mocks.wake,
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ set: mocks.cookieSet }),
}));
vi.mock("./booking-runtime.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./booking-runtime.server")>()),
  loadBookingWebRuntimes: mocks.runtimes,
}));

import { createBookingSecretCipher } from "@provena/integrations/booking-sync/ingress";

const { loadBookingWebRuntimes: realRuntimes } = await vi.importActual<
  typeof import("./booking-runtime.server")
>("./booking-runtime.server");

import {
  disconnectBookingAction,
  inviteBookingAction,
  resolveMeetingBookingAction,
} from "./booking-sync-actions";
import {
  disconnectBookingPublicAction,
  startBookingOAuthAction,
  submitCalcomApiKeyAction,
} from "./public-booking-actions";

const id = "00000000-0000-4000-8000-000000000001";
const authId = "00000000-0000-4000-8000-000000000002";
const outbox = "00000000-0000-4000-8000-000000000003";
const idle = { status: "idle" } as const;
const token = "x".repeat(43);
const key = randomBytes(32).toString("base64");
const apiKey = "cal_live_0123456789abcdef";

const oauthConfig = {
  appOrigin: "https://app.example.test",
  databaseUrl: "postgresql://test-only",
  calcomTokenEncryptionKey: key,
  calcomOAuth: { clientId: "client", clientSecret: "secret" },
};

function invitation(liveProvider: string | null) {
  return {
    outcome: "loaded",
    invitationId: id,
    companyName: "Synthetic Co",
    email: "manager@example.test",
    expiresAt: "2026-12-20T00:00:00Z",
    status: "pending",
    errorCode: null,
    provider: null,
    liveProvider,
  };
}

function form(value: Record<string, string>) {
  const data = new FormData();
  for (const [name, item] of Object.entries(value)) data.set(name, item);
  return data;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.runtimes.mockImplementation(realRuntimes);
  mocks.actor.mockResolvedValue({ id, authUserId: authId });
  mocks.config.mockReturnValue({
    appOrigin: "https://app.example.test",
    databaseUrl: "postgresql://test-only",
    calcomTokenEncryptionKey: key,
  });
  mocks.close.mockResolvedValue(undefined);
  mocks.create.mockReturnValue({
    close: mocks.close,
    createBookingInvitation: mocks.invite,
    disconnectBookingConnection: mocks.disconnect,
    submitCalcomApiKey: mocks.submit,
    beginBookingOAuth: mocks.begin,
    disconnectBookingByInvitation: mocks.publicDisconnect,
    loadBookingInvitation: mocks.loadInvitation,
    resolveMeetingBooking: mocks.resolve,
  });
  mocks.invite.mockResolvedValue({
    outcome: "accepted",
    invitationId: id,
    expiresAt: "2026-12-02T00:00:00Z",
  });
  mocks.submit.mockResolvedValue({
    outcome: "accepted",
    outboxEventId: outbox,
    correlationId: id,
  });
});

describe("booking sync Member commands", () => {
  it("stores only the hash of a fresh link and returns the path once", async () => {
    const result = await inviteBookingAction(
      idle,
      form({ companyId: id, email: "Lee@Example.com", idempotencyKey: id }),
    );
    expect(result.status).toBe("success");
    if (result.status !== "success") throw new Error("expected success");
    const linkToken = result.connectionPath.split("/").at(-1) ?? "";
    expect(result.connectionPath).toMatch(
      /^\/connect\/calcom\/[A-Za-z0-9_-]{43}$/u,
    );
    const [actor, command] = mocks.invite.mock.calls[0] ?? [];
    expect(actor).toEqual({ actorMemberId: id, actorAuthUserId: authId });
    expect(command).toMatchObject({
      companyId: id,
      email: "lee@example.com",
      tokenHash: createHash("sha256").update(linkToken).digest("hex"),
    });
    expect(JSON.stringify(command)).not.toContain(linkToken);
  });

  it.each([
    [{ companyId: id, email: "x", idempotencyKey: id }],
    [{ companyId: "nope", email: "lee@example.com", idempotencyKey: id }],
    [
      {
        companyId: id,
        email: "lee@example.com",
        idempotencyKey: id,
        extra: "1",
      },
    ],
  ])("refuses malformed input before opening the database", async (value) => {
    await expect(inviteBookingAction(idle, form(value))).resolves.toEqual({
      status: "error",
      code: "invalid",
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("maps every refusal and a missing encryption key", async () => {
    for (const [outcome, code] of [
      ["actor_forbidden", "forbidden"],
      ["not_found", "not_found"],
      ["idempotency_conflict", "unavailable"],
    ] as const) {
      mocks.invite.mockResolvedValueOnce({ outcome });
      await expect(
        inviteBookingAction(
          idle,
          form({ companyId: id, email: "lee@example.com", idempotencyKey: id }),
        ),
      ).resolves.toEqual({ status: "error", code });
    }
    mocks.config.mockReturnValue({ databaseUrl: "postgresql://test-only" });
    await expect(
      inviteBookingAction(
        idle,
        form({ companyId: id, email: "lee@example.com", idempotencyKey: id }),
      ),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
  });

  it("checks the Member before anything else", async () => {
    mocks.actor.mockRejectedValue(new Error("NEXT_REDIRECT"));
    await expect(
      disconnectBookingAction(idle, form({ connectionId: id })),
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("wakes the outbox after a committed disconnect", async () => {
    mocks.disconnect.mockResolvedValue({
      outcome: "accepted",
      outboxEventId: outbox,
    });
    await expect(
      disconnectBookingAction(idle, form({ connectionId: id })),
    ).resolves.toEqual({
      status: "success",
    });
    expect(mocks.wake).toHaveBeenCalledWith(
      expect.objectContaining({ outboxEventId: outbox }),
    );
    mocks.disconnect.mockRejectedValue(new Error("db"));
    await expect(
      disconnectBookingAction(idle, form({ connectionId: id })),
    ).resolves.toEqual({
      status: "error",
      code: "unavailable",
    });
  });
});

describe("resolving an ambiguous booking", () => {
  const candidacy = "00000000-0000-4000-8000-000000000004";

  it("links to the chosen candidacy and dismisses without one", async () => {
    mocks.resolve.mockResolvedValue({ outcome: "accepted" });
    await expect(
      resolveMeetingBookingAction(
        idle,
        form({ bookingId: id, action: "link", candidacyId: candidacy }),
      ),
    ).resolves.toEqual({ status: "success" });
    expect(mocks.resolve).toHaveBeenLastCalledWith(
      { actorMemberId: id, actorAuthUserId: authId },
      expect.objectContaining({
        bookingId: id,
        action: "link",
        candidacyId: candidacy,
      }),
    );
    await expect(
      resolveMeetingBookingAction(
        idle,
        form({ bookingId: id, action: "dismiss" }),
      ),
    ).resolves.toEqual({ status: "success" });
    expect(mocks.resolve).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ action: "dismiss", candidacyId: null }),
    );
    expect(mocks.revalidate).toHaveBeenCalled();
  });

  it("refuses a link without a candidacy and a dismissal with one", async () => {
    for (const value of [
      { bookingId: id, action: "link" },
      { bookingId: id, action: "dismiss", candidacyId: candidacy },
      { bookingId: "nope", action: "dismiss" },
    ])
      await expect(
        resolveMeetingBookingAction(idle, form(value)),
      ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("maps every refusal", async () => {
    for (const [outcome, code] of [
      ["actor_forbidden", "forbidden"],
      ["not_found", "not_found"],
      ["state_conflict", "conflict"],
      ["invalid_request", "invalid"],
    ] as const) {
      mocks.resolve.mockResolvedValueOnce({ outcome });
      await expect(
        resolveMeetingBookingAction(
          idle,
          form({ bookingId: id, action: "dismiss" }),
        ),
      ).resolves.toEqual({ status: "error", code });
    }
    mocks.resolve.mockRejectedValueOnce(new Error("db"));
    await expect(
      resolveMeetingBookingAction(
        idle,
        form({ bookingId: id, action: "dismiss" }),
      ),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
  });
});

describe("booking sync public link commands", () => {
  it("encrypts the pasted key before it reaches the database", async () => {
    await expect(
      submitCalcomApiKeyAction(idle, form({ token, apiKey: ` ${apiKey} ` })),
    ).resolves.toEqual({ status: "pending" });
    const [hash, envelope] = mocks.submit.mock.calls[0] ?? [];
    expect(hash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(envelope).not.toContain(apiKey);
    expect(
      createBookingSecretCipher("calcom", [{ version: 1, key }]).decrypt(
        "api_key",
        envelope,
      ),
    ).toBe(apiKey);
    expect(mocks.wake).toHaveBeenCalledWith({
      correlationId: id,
      outboxEventId: outbox,
    });
  });

  it("refuses a key that is not cal.com's, and extra fields", async () => {
    await expect(
      submitCalcomApiKeyAction(
        idle,
        form({ token, apiKey: "sk-not-calcom-key-123" }),
      ),
    ).resolves.toEqual({ status: "error", code: "invalid_key" });
    await expect(
      submitCalcomApiKeyAction(idle, form({ token, apiKey, companyId: id })),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("offers no OAuth without the client pair or for a provider with no runtime", async () => {
    await expect(
      startBookingOAuthAction(idle, form({ token, provider: "calcom" })),
    ).resolves.toEqual({
      status: "error",
      code: "unavailable",
    });
    mocks.config.mockReturnValue(oauthConfig);
    for (const provider of ["calendly", "google_calendar", "zoom"])
      await expect(
        startBookingOAuthAction(idle, form({ token, provider })),
      ).resolves.toEqual({ status: "error", code: "unavailable" });
    await expect(
      startBookingOAuthAction(idle, form({ token })),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
    expect(mocks.begin).not.toHaveBeenCalled();
  });

  it("records a hashed state and encrypted verifier, then redirects to cal.com", async () => {
    mocks.config.mockReturnValue(oauthConfig);
    mocks.begin.mockResolvedValue({ outcome: "accepted" });
    await startBookingOAuthAction(idle, form({ token, provider: "calcom" }));
    const target = new URL(String(mocks.redirect.mock.calls[0]?.[0]));
    expect(target.origin).toBe("https://app.cal.com");
    expect(target.searchParams.get("redirect_uri")).toBe(
      "https://app.example.test/connect/calcom/callback",
    );
    const state = target.searchParams.get("state") ?? "";
    const [provider, command] = mocks.begin.mock.calls[0] ?? [];
    expect(provider).toBe("calcom");
    expect(command).toMatchObject({
      tokenHash: createHash("sha256").update(token).digest("hex"),
      stateHash: createHash("sha256").update(state).digest("hex"),
    });
    expect(
      createBookingSecretCipher("calcom", [{ version: 1, key }]).decrypt(
        "pkce_verifier",
        command.verifierEnvelope,
      ),
    ).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    // Scoped to the callback alone: a /connect path would send the link
    // token to every other connect page.
    expect(mocks.cookieSet).toHaveBeenCalledTimes(1);
    expect(mocks.cookieSet).toHaveBeenCalledWith(
      "provena_calcom_connect",
      token,
      {
        httpOnly: true,
        maxAge: 600,
        path: "/connect/calcom/callback",
        sameSite: "lax",
        secure: true,
      },
    );
  });

  it("hands the attempt's PKCE verifier to the provider's consent URL", async () => {
    mocks.config.mockReturnValue(oauthConfig);
    mocks.begin.mockResolvedValue({ outcome: "accepted" });
    const real = realRuntimes().calcom;
    if (real?.oauth == null) throw new Error("expected cal.com OAuth");
    const authorizationUrl = vi.fn<
      (state: string, verifier: string) => `https://${string}`
    >((state) => `https://consent.example.test/?state=${state}`);
    mocks.runtimes.mockReturnValue({
      calcom: { ...real, oauth: { ...real.oauth, authorizationUrl } },
    });
    await startBookingOAuthAction(idle, form({ token, provider: "calcom" }));
    const [state, verifier] = authorizationUrl.mock.calls[0] ?? [];
    const [, command] = mocks.begin.mock.calls[0] ?? [];
    expect(command.stateHash).toBe(
      createHash("sha256")
        .update(state ?? "")
        .digest("hex"),
    );
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(
      createBookingSecretCipher("calcom", [{ version: 1, key }]).decrypt(
        "pkce_verifier",
        command.verifierEnvelope,
      ),
    ).toBe(verifier);
    expect(mocks.redirect).toHaveBeenCalledWith(
      `https://consent.example.test/?state=${state}`,
    );
  });

  it("names the live provider when OAuth setup is refused for another provider", async () => {
    mocks.config.mockReturnValue(oauthConfig);
    mocks.begin.mockResolvedValue({
      outcome: "already_connected_other_provider",
    });
    mocks.loadInvitation.mockResolvedValueOnce(invitation("calendly"));
    await expect(
      startBookingOAuthAction(idle, form({ token, provider: "calcom" })),
    ).resolves.toEqual({
      status: "error",
      code: "already_connected_other_provider",
      liveProvider: "calendly",
    });
    mocks.loadInvitation.mockResolvedValueOnce({ outcome: "unavailable" });
    await expect(
      startBookingOAuthAction(idle, form({ token, provider: "calcom" })),
    ).resolves.toEqual({
      status: "error",
      code: "already_connected_other_provider",
      liveProvider: null,
    });
    expect(mocks.cookieSet).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("names the live provider when the key door refuses while another provider is live", async () => {
    mocks.submit.mockResolvedValue({ outcome: "unavailable" });
    mocks.loadInvitation.mockResolvedValueOnce(invitation("google_calendar"));
    await expect(
      submitCalcomApiKeyAction(idle, form({ token, apiKey })),
    ).resolves.toEqual({
      status: "error",
      code: "already_connected_other_provider",
      liveProvider: "google_calendar",
    });
    // An unusable link, or cal.com itself live, stays a plain refusal.
    for (const loaded of [
      { outcome: "unavailable" },
      invitation(null),
      invitation("calcom"),
    ]) {
      mocks.loadInvitation.mockResolvedValueOnce(loaded);
      await expect(
        submitCalcomApiKeyAction(idle, form({ token, apiKey })),
      ).resolves.toEqual({ status: "error", code: "unavailable" });
    }
    expect(mocks.wake).not.toHaveBeenCalled();
  });

  it.each(["calcom", "calendly", "google_calendar"] as const)(
    "disconnects %s through the link and names it, read before the link is revoked",
    async (provider) => {
      const order: string[] = [];
      mocks.loadInvitation.mockImplementationOnce(async () => {
        order.push("load");
        return { ...invitation(provider), status: "connected", provider };
      });
      mocks.publicDisconnect.mockImplementationOnce(async () => {
        order.push("disconnect");
        return {
          outcome: "accepted",
          outboxEventId: outbox,
          correlationId: id,
        };
      });
      await expect(
        disconnectBookingPublicAction(idle, form({ token })),
      ).resolves.toEqual({ status: "disconnected", provider });
      expect(order).toEqual(["load", "disconnect"]);
      const hash = createHash("sha256").update(token).digest("hex");
      expect(mocks.loadInvitation).toHaveBeenCalledWith(hash);
      expect(mocks.publicDisconnect).toHaveBeenCalledWith(hash);
      expect(mocks.wake).toHaveBeenCalledWith({
        correlationId: id,
        outboxEventId: outbox,
      });
    },
  );

  it("still disconnects when the provider cannot be read first", async () => {
    for (const read of [
      () => Promise.resolve({ outcome: "unavailable" }),
      () => Promise.reject(new Error("read failed")),
    ]) {
      mocks.loadInvitation.mockImplementationOnce(read);
      mocks.publicDisconnect.mockResolvedValueOnce({
        outcome: "accepted",
        outboxEventId: null,
        correlationId: id,
      });
      await expect(
        disconnectBookingPublicAction(idle, form({ token })),
      ).resolves.toEqual({ status: "disconnected", provider: null });
    }
    expect(mocks.publicDisconnect).toHaveBeenCalledTimes(2);
  });

  it("reports an unusable link", async () => {
    mocks.loadInvitation.mockResolvedValueOnce({ outcome: "unavailable" });
    mocks.publicDisconnect.mockResolvedValueOnce({ outcome: "unavailable" });
    await expect(
      disconnectBookingPublicAction(idle, form({ token })),
    ).resolves.toEqual({
      status: "error",
      code: "unavailable",
    });
  });
});
