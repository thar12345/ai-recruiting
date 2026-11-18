// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authorizeActiveMember: vi.fn(),
  bindFirstLoginMember: vi.fn(),
  close: vi.fn(),
  commitCookies: vi.fn(),
  createDatabase: vi.fn(),
  createWritableSupabaseServerClient: vi.fn(),
  discardCookies: vi.fn(),
  exchangeCodeForSession: vi.fn(),
  setSession: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@provena/application", () => ({
  authorizeActiveMember: mocks.authorizeActiveMember,
  bindFirstLoginMember: mocks.bindFirstLoginMember,
}));

vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({
      appOrigin: "https://staging.provena.example",
      databaseUrl: "postgresql://test-only",
      internalServiceToken: "test-only-internal-service-token-long-enough",
      supabaseUrl: "https://project.supabase.co",
      workflowsInternalBaseUrl: "https://workflows-staging.provena.example",
    }),
}));

vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));

vi.mock("@/lib/supabase/server", () => ({
  createWritableSupabaseServerClient: mocks.createWritableSupabaseServerClient,
}));

import { GET } from "./route";

const code = "00000000-0000-4000-8000-000000000301";
const flowId = "flow_id_0123456789";
const authUserId = "00000000-0000-4000-8000-000000000101";

function googleUser() {
  return {
    app_metadata: { provider: "google", providers: ["google"] },
    aud: "authenticated",
    created_at: "2026-08-30T12:00:00.000Z",
    email: "member@example.com",
    email_confirmed_at: "2026-08-30T12:00:00.000Z",
    id: authUserId,
    identities: [{ provider: "google" }],
    is_anonymous: false,
    role: "authenticated",
    user_metadata: {
      avatar_url: "https://images.example.test/member.png",
      email: "member@example.com",
      email_verified: true,
      full_name: "Ada Lovelace",
    },
  };
}

function providerlessSession(user = googleUser()) {
  return {
    access_token: "supabase-access-token",
    expires_at: 1_900_000_000,
    expires_in: 3_600,
    refresh_token: "supabase-refresh-token",
    token_type: "bearer",
    user,
  };
}

function callbackRequest(query: string = `code=${code}&sb_flow_id=${flowId}`) {
  return new Request(`https://staging.provena.example/auth/callback?${query}`);
}

function expectFixedRedirect(response: Response, path: string): void {
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe(
    `https://staging.provena.example${path}`,
  );
  expect(response.headers.get("cache-control")).toBe(
    "private, no-cache, no-store, must-revalidate, max-age=0",
  );
  expect(response.headers.get("expires")).toBe("0");
  expect(response.headers.get("pragma")).toBe("no-cache");
}

describe("Google Auth callback", () => {
  beforeEach(() => {
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: {
        session: {
          access_token: "supabase-access-token",
          refresh_token: "supabase-refresh-token",
        },
      },
      error: null,
    });
    const user = googleUser();
    mocks.setSession.mockResolvedValue({
      data: { session: providerlessSession(user), user },
      error: null,
    });
    mocks.signOut.mockResolvedValue({ error: null });
    mocks.createWritableSupabaseServerClient.mockResolvedValue({
      commitCookies: mocks.commitCookies,
      discardCookies: mocks.discardCookies,
      responseHeaders: new Headers({ "X-Auth-Test": "preserved" }),
      supabase: {
        auth: {
          exchangeCodeForSession: mocks.exchangeCodeForSession,
          setSession: mocks.setSession,
          signOut: mocks.signOut,
        },
      },
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue({ close: mocks.close });
    mocks.bindFirstLoginMember.mockResolvedValue({ member: {}, ok: true });
    mocks.authorizeActiveMember.mockResolvedValue({ member: {}, ok: true });
  });

  it("exchanges the correlated PKCE code, verifies the user, binds, rechecks, and closes", async () => {
    const response = await GET(callbackRequest());

    expectFixedRedirect(response, "/dashboard");
    expect(response.headers.get("x-auth-test")).toBe("preserved");
    expect(mocks.createWritableSupabaseServerClient).toHaveBeenCalledWith({
      deferCookieWrites: true,
    });
    expect(mocks.exchangeCodeForSession).toHaveBeenCalledWith(code, {
      flowId,
    });
    expect(mocks.setSession).toHaveBeenCalledWith({
      access_token: "supabase-access-token",
      refresh_token: "supabase-refresh-token",
    });
    expect(mocks.setSession.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.exchangeCodeForSession.mock.invocationCallOrder[0] ?? 0,
    );
    expect(mocks.bindFirstLoginMember).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        authUserId,
        email: "member@example.com",
      }),
    );
    expect(mocks.authorizeActiveMember).toHaveBeenCalledWith(
      expect.any(Object),
      { authUserId, email: "member@example.com" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.commitCookies).toHaveBeenCalledOnce();
    expect(mocks.discardCookies).not.toHaveBeenCalled();
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it.each([
    ["a missing flow id", `code=${code}`],
    ["a duplicate code", `code=${code}&code=${code}&sb_flow_id=${flowId}`],
    [
      "hostile redirect input",
      `code=${code}&sb_flow_id=${flowId}&next=https://attacker.example`,
    ],
    ["provider error text", "error=access_denied&error_description=private"],
  ])("clears local Auth before rejecting %s", async (_label, query) => {
    const response = await GET(callbackRequest(query));

    expectFixedRedirect(response, "/not-authorized");
    expect(response.headers.get("x-auth-test")).toBe("preserved");
    expect(mocks.createWritableSupabaseServerClient).toHaveBeenCalledOnce();
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(mocks.exchangeCodeForSession).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("clears the local session when code exchange fails", async () => {
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: { session: null },
      error: new Error("expired code"),
    });

    const response = await GET(callbackRequest());

    expectFixedRedirect(response, "/not-authorized");
    expect(mocks.setSession).not.toHaveBeenCalled();
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("denies an unconfirmed Auth user before Member access", async () => {
    const user = googleUser();
    Reflect.deleteProperty(user, "email_confirmed_at");
    mocks.setSession.mockResolvedValue({
      data: { session: providerlessSession(user), user },
      error: null,
    });

    const response = await GET(callbackRequest());

    expectFixedRedirect(response, "/not-authorized");
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("closes and clears the session after a failed continuing recheck", async () => {
    mocks.authorizeActiveMember.mockResolvedValue({
      error: { code: "member_access_denied", kind: "forbidden" },
      ok: false,
    });

    const response = await GET(callbackRequest());

    expectFixedRedirect(response, "/not-authorized");
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("discards the intermediate OAuth session when denial sign-out fails", async () => {
    mocks.authorizeActiveMember.mockResolvedValue({
      error: { code: "member_access_denied", kind: "forbidden" },
      ok: false,
    });
    mocks.signOut.mockRejectedValue(new Error("local removal failed"));

    const response = await GET(callbackRequest());

    expectFixedRedirect(response, "/not-authorized");
    expect(mocks.discardCookies).toHaveBeenCalledOnce();
    expect(mocks.commitCookies).not.toHaveBeenCalled();
  });

  it("fails closed when database close fails", async () => {
    mocks.close.mockRejectedValue(new Error("close failed"));

    const response = await GET(callbackRequest());

    expectFixedRedirect(response, "/not-authorized");
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: "local" });
  });
});
