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
  resolve: vi.fn(),
  revalidate: vi.fn(),
  wake: vi.fn(),
  redirect: vi.fn(),
  cookieSet: vi.fn(),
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

import { createCalcomSecretCipher } from "@provena/integrations/calcom/ingress";

import {
  disconnectCalcomAction,
  inviteCalcomAction,
  resolveCalcomBookingAction,
} from "./calcom-actions";
import {
  disconnectCalcomPublicAction,
  startCalcomOAuthAction,
  submitCalcomApiKeyAction,
} from "./public-calcom-actions";

const id = "00000000-0000-4000-8000-000000000001";
const authId = "00000000-0000-4000-8000-000000000002";
const outbox = "00000000-0000-4000-8000-000000000003";
const idle = { status: "idle" } as const;
const token = "x".repeat(43);
const key = randomBytes(32).toString("base64");
const apiKey = "cal_live_0123456789abcdef";

function form(value: Record<string, string>) {
  const data = new FormData();
  for (const [name, item] of Object.entries(value)) data.set(name, item);
  return data;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue({ id, authUserId: authId });
  mocks.config.mockReturnValue({
    appOrigin: "https://app.example.test",
    databaseUrl: "postgresql://test-only",
    calcomTokenEncryptionKey: key,
  });
  mocks.close.mockResolvedValue(undefined);
  mocks.create.mockReturnValue({
    close: mocks.close,
    createCalcomInvitation: mocks.invite,
    disconnectCalcomConnection: mocks.disconnect,
    submitCalcomApiKey: mocks.submit,
    beginCalcomOAuth: mocks.begin,
    disconnectCalcomByInvitation: mocks.publicDisconnect,
    resolveCalcomBooking: mocks.resolve,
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

describe("cal.com Member commands", () => {
  it("stores only the hash of a fresh link and returns the path once", async () => {
    const result = await inviteCalcomAction(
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
    await expect(inviteCalcomAction(idle, form(value))).resolves.toEqual({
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
        inviteCalcomAction(
          idle,
          form({ companyId: id, email: "lee@example.com", idempotencyKey: id }),
        ),
      ).resolves.toEqual({ status: "error", code });
    }
    mocks.config.mockReturnValue({ databaseUrl: "postgresql://test-only" });
    await expect(
      inviteCalcomAction(
        idle,
        form({ companyId: id, email: "lee@example.com", idempotencyKey: id }),
      ),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
  });

  it("checks the Member before anything else", async () => {
    mocks.actor.mockRejectedValue(new Error("NEXT_REDIRECT"));
    await expect(
      disconnectCalcomAction(idle, form({ connectionId: id })),
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("wakes the outbox after a committed disconnect", async () => {
    mocks.disconnect.mockResolvedValue({
      outcome: "accepted",
      outboxEventId: outbox,
    });
    await expect(
      disconnectCalcomAction(idle, form({ connectionId: id })),
    ).resolves.toEqual({
      status: "success",
    });
    expect(mocks.wake).toHaveBeenCalledWith(
      expect.objectContaining({ outboxEventId: outbox }),
    );
    mocks.disconnect.mockRejectedValue(new Error("db"));
    await expect(
      disconnectCalcomAction(idle, form({ connectionId: id })),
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
      resolveCalcomBookingAction(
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
      resolveCalcomBookingAction(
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
        resolveCalcomBookingAction(idle, form(value)),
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
        resolveCalcomBookingAction(
          idle,
          form({ bookingId: id, action: "dismiss" }),
        ),
      ).resolves.toEqual({ status: "error", code });
    }
    mocks.resolve.mockRejectedValueOnce(new Error("db"));
    await expect(
      resolveCalcomBookingAction(
        idle,
        form({ bookingId: id, action: "dismiss" }),
      ),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
  });
});

describe("cal.com public link commands", () => {
  it("encrypts the pasted key before it reaches the database", async () => {
    await expect(
      submitCalcomApiKeyAction(idle, form({ token, apiKey: ` ${apiKey} ` })),
    ).resolves.toEqual({ status: "pending" });
    const [hash, envelope] = mocks.submit.mock.calls[0] ?? [];
    expect(hash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(envelope).not.toContain(apiKey);
    expect(
      createCalcomSecretCipher([{ version: 1, key }]).decrypt(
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

  it("offers no OAuth without the client pair", async () => {
    await expect(
      startCalcomOAuthAction(idle, form({ token })),
    ).resolves.toEqual({
      status: "error",
      code: "unavailable",
    });
    expect(mocks.begin).not.toHaveBeenCalled();
  });

  it("records a hashed state and encrypted verifier, then redirects to cal.com", async () => {
    mocks.config.mockReturnValue({
      appOrigin: "https://app.example.test",
      databaseUrl: "postgresql://test-only",
      calcomTokenEncryptionKey: key,
      calcomOAuth: { clientId: "client", clientSecret: "secret" },
    });
    mocks.begin.mockResolvedValue({ outcome: "accepted" });
    await startCalcomOAuthAction(idle, form({ token }));
    const target = new URL(String(mocks.redirect.mock.calls[0]?.[0]));
    expect(target.origin).toBe("https://app.cal.com");
    expect(target.searchParams.get("redirect_uri")).toBe(
      "https://app.example.test/connect/calcom/callback",
    );
    const state = target.searchParams.get("state") ?? "";
    expect(mocks.begin.mock.calls[0]?.[1]).toBe(
      createHash("sha256").update(state).digest("hex"),
    );
    expect(mocks.cookieSet).toHaveBeenCalledWith(
      "provena_calcom_connect",
      token,
      expect.objectContaining({
        httpOnly: true,
        path: "/connect/calcom",
        secure: true,
      }),
    );
  });

  it("disconnects through the link and reports an unusable link", async () => {
    mocks.publicDisconnect.mockResolvedValueOnce({
      outcome: "accepted",
      outboxEventId: outbox,
      correlationId: id,
    });
    await expect(
      disconnectCalcomPublicAction(idle, form({ token })),
    ).resolves.toEqual({
      status: "disconnected",
    });
    mocks.publicDisconnect.mockResolvedValueOnce({ outcome: "unavailable" });
    await expect(
      disconnectCalcomPublicAction(idle, form({ token })),
    ).resolves.toEqual({
      status: "error",
      code: "unavailable",
    });
  });
});
