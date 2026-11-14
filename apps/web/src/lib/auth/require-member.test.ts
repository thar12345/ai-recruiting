// @vitest-environment node
vi.mock("@/lib/sourcing-read-diagnostics", () => ({
  sourcingReadReporter: async () => mocks.report,
}));

import { normalizeMemberEmail, type ActiveMember } from "@provena/domain";
import {
  AuthApiError,
  AuthInvalidJwtError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
} from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  report: vi.fn(),
  authorizeActiveMember: vi.fn(),
  close: vi.fn(),
  connection: vi.fn(),
  createDatabase: vi.fn(),
  createSupabaseServerClient: vi.fn(),
  getClaims: vi.fn(),
  getUser: vi.fn(),
  headers: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("next/headers", () => ({
  headers: mocks.headers,
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

vi.mock("next/server", () => ({
  connection: mocks.connection,
}));

vi.mock("@provena/application", async (load) => ({
  ...(await load<typeof import("@provena/application")>()),
  authorizeActiveMember: mocks.authorizeActiveMember,
}));

vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({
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
  createSupabaseServerClient: mocks.createSupabaseServerClient,
}));

import {
  readActiveMember,
  requireActiveMember,
  requireMember,
} from "./require-member";

const authUserId = "00000000-0000-4000-8000-000000000101";
function testMemberEmail() {
  const result = normalizeMemberEmail("member@example.com");
  if (!result.ok) throw new Error("Invalid test member email.");
  return result.value;
}
const memberEmail = testMemberEmail();
const identity = Object.freeze({ authUserId, email: memberEmail });

function claims(overrides: Record<string, unknown> = {}) {
  return {
    app_metadata: { provider: "google", providers: ["google"] },
    aud: "authenticated",
    email: "member@example.com",
    exp: 1_800_000_000,
    is_anonymous: false,
    iss: "https://project.supabase.co/auth/v1",
    role: "authenticated",
    session_id: "00000000-0000-4000-8000-000000000301",
    sub: authUserId,
    user_metadata: { email: "member@example.com", email_verified: true },
    ...overrides,
  };
}

function verified(
  overrides: Record<string, unknown> = {},
  header: Record<string, unknown> = { alg: "ES256", kid: "signing-key" },
) {
  return {
    data: { claims: claims(overrides), header, signature: [] },
    error: null,
  };
}

function activeMember(
  overrides: Partial<Pick<ActiveMember, "avatarUrl" | "displayName">> = {},
): ActiveMember {
  return Object.freeze({
    authUserId,
    avatarUrl: "https://images.example.test/avatar.png",
    displayName: "Ada Lovelace",
    email: memberEmail,
    id: "00000000-0000-4000-8000-000000000201",
    lockVersion: BigInt(1),
    status: "active",
    ...overrides,
  });
}

describe("requireMember", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.headers.mockResolvedValue({});
    mocks.redirect.mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.getClaims.mockResolvedValue(verified());
    mocks.createSupabaseServerClient.mockResolvedValue({
      auth: { getClaims: mocks.getClaims, getUser: mocks.getUser },
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue({ close: mocks.close });
    mocks.authorizeActiveMember.mockResolvedValue({
      member: activeMember(),
      ok: true,
    });
  });

  it("verifies the session locally and rechecks the active Member", async () => {
    await expect(requireMember()).resolves.toEqual({
      avatarUrl: "https://images.example.test/avatar.png",
      displayName: "Ada Lovelace",
      initials: "AL",
    });

    expect(mocks.connection).toHaveBeenCalledOnce();
    expect(mocks.connection.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.getClaims.mock.invocationCallOrder[0] ?? 0,
    );
    expect(mocks.getClaims).toHaveBeenCalledOnce();
    expect(mocks.getUser).not.toHaveBeenCalled();
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      { runtime: "web", readDiagnostics: mocks.report },
    );
    expect(mocks.authorizeActiveMember).toHaveBeenCalledWith(
      expect.any(Object),
      identity,
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a content-free success diagnostic for asymmetric keys", async () => {
    await requireActiveMember();

    expect(mocks.report).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "verified_user",
        stage: "auth",
        outcome: "success",
      }),
    );
    expect(mocks.report).not.toHaveBeenCalledWith(
      expect.objectContaining({ code: "AUTH_SYMMETRIC_FALLBACK" }),
    );
  });

  it("accepts a token whose issuer spelling differs from the configured URL", async () => {
    mocks.getClaims.mockResolvedValue(
      verified({ iss: "http://localhost:54321/auth/v1" }),
    );

    await expect(requireActiveMember()).resolves.toMatchObject({ authUserId });
  });

  it("flags a token without a key id, which also costs an Auth round trip", async () => {
    mocks.getClaims.mockResolvedValue(verified({}, { alg: "ES256" }));

    await requireActiveMember();

    expect(mocks.report).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: "success",
        code: "AUTH_SYMMETRIC_FALLBACK",
      }),
    );
  });

  it("flags the symmetric-key fallback that costs an Auth round trip", async () => {
    mocks.getClaims.mockResolvedValue(verified({}, { alg: "HS256" }));

    await requireActiveMember();

    expect(mocks.report).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "verified_user",
        stage: "auth",
        outcome: "success",
        code: "AUTH_SYMMETRIC_FALLBACK",
      }),
    );
  });

  it("does not derive display data from the Member email", async () => {
    mocks.authorizeActiveMember.mockResolvedValue({
      member: activeMember({ avatarUrl: null, displayName: null }),
      ok: true,
    });

    await expect(requireMember()).resolves.toEqual({
      avatarUrl: null,
      displayName: null,
      initials: "P",
    });
  });

  it("uses a non-punctuation initial for a punctuation-only name", async () => {
    mocks.authorizeActiveMember.mockResolvedValue({
      member: activeMember({ displayName: "---" }),
      ok: true,
    });

    await expect(requireMember()).resolves.toMatchObject({ initials: "P" });
  });

  it("sends an absent local Auth session to login before database access", async () => {
    mocks.getClaims.mockResolvedValue({
      data: null,
      error: new AuthSessionMissingError(),
    });

    await expect(requireMember()).rejects.toThrow("redirect:/login");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("sends a missing session without an error to login before database access", async () => {
    mocks.getClaims.mockResolvedValue({ data: null, error: null });

    await expect(requireMember()).rejects.toThrow("redirect:/login");
    expect(mocks.report).toHaveBeenCalledWith(
      expect.objectContaining({ stage: "auth", outcome: "forbidden" }),
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["an expired token", "JWT has expired"],
    ["a forged signature", "Invalid JWT signature"],
  ])("sends %s to login before database access", async (_label, message) => {
    mocks.getClaims.mockResolvedValue({
      data: null,
      error: new AuthInvalidJwtError(message),
    });

    await expect(requireMember()).rejects.toThrow("redirect:/login");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["a revoked session", new AuthApiError("gone", 403, "session_not_found")],
    ["a banned user", new AuthApiError("banned", 403, "user_banned")],
    ["a server-rejected token", new AuthApiError("bad", 401, "bad_jwt")],
  ])("sends %s to denial instead of a login loop", async (_label, error) => {
    mocks.getClaims.mockResolvedValue({ data: null, error });

    await expect(requireMember()).rejects.toThrow("redirect:/not-authorized");
    expect(mocks.report).toHaveBeenCalledWith(
      expect.objectContaining({
        stage: "auth",
        outcome: "forbidden",
        code: "AUTH_DENIED",
      }),
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("fails unavailable Auth closed without creating a login redirect loop", async () => {
    mocks.getClaims.mockResolvedValue({
      data: null,
      error: new AuthRetryableFetchError("provider detail", 503),
    });

    await expect(requireMember()).rejects.toThrow(
      "Authentication is unavailable.",
    );
    expect(mocks.report).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "verified_user",
        stage: "auth",
        outcome: "failure",
      }),
    );
    expect(mocks.report).not.toHaveBeenCalledWith(
      expect.objectContaining({ stage: "auth", outcome: "success" }),
    );
    expect(JSON.stringify(mocks.report.mock.calls)).not.toContain(
      "provider detail",
    );
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("fails a thrown Auth transport error closed without redirecting", async () => {
    mocks.getClaims.mockRejectedValue(new Error("provider detail"));

    await expect(requireMember()).rejects.toThrow(
      "Authentication is unavailable.",
    );
    expect(mocks.report).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "verified_user",
        stage: "auth",
        outcome: "failure",
      }),
    );
    expect(mocks.report).not.toHaveBeenCalledWith(
      expect.objectContaining({ stage: "auth", outcome: "success" }),
    );
    expect(JSON.stringify(mocks.report.mock.calls)).not.toContain(
      "provider detail",
    );
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["the wrong audience", { aud: "anon" }],
    ["an anonymous user", { is_anonymous: true }],
    [
      "a non-Google provider",
      { app_metadata: { provider: "email", providers: ["email"] } },
    ],
    [
      "an unverified provider email",
      { user_metadata: { email: "member@example.com", email_verified: false } },
    ],
  ])(
    "sends validly signed claims with %s to the fixed denial state",
    async (_label, override) => {
      mocks.getClaims.mockResolvedValue(verified(override));

      await expect(requireMember()).rejects.toThrow("redirect:/not-authorized");
      expect(mocks.report).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: "verified_user",
          stage: "auth",
          outcome: "forbidden",
          category: "schema_validation",
          code: "AUTH_CLAIMS_INVALID",
        }),
      );
      expect(mocks.report).not.toHaveBeenCalledWith(
        expect.objectContaining({ stage: "auth", outcome: "success" }),
      );
      expect(JSON.stringify(mocks.report.mock.calls)).not.toContain(
        "member@example.com",
      );
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.authorizeActiveMember).not.toHaveBeenCalled();
    },
  );

  it("closes the database before denying a revoked or deleted Member", async () => {
    mocks.authorizeActiveMember.mockResolvedValue({
      error: { code: "member_access_denied", kind: "forbidden" },
      ok: false,
    });

    await expect(requireMember()).rejects.toThrow("redirect:/not-authorized");
    expect(mocks.getClaims).toHaveBeenCalledOnce();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("denies a deleted Auth user whose token still verifies, through the Member check", async () => {
    mocks.authorizeActiveMember.mockResolvedValue({
      error: { code: "member_access_denied", kind: "forbidden" },
      ok: false,
    });

    await expect(requireActiveMember()).rejects.toThrow(
      "redirect:/not-authorized",
    );
    expect(mocks.authorizeActiveMember).toHaveBeenCalledWith(
      expect.any(Object),
      identity,
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("closes the database when the Member lookup fails", async () => {
    mocks.authorizeActiveMember.mockRejectedValue(new Error("database down"));

    await expect(requireMember()).rejects.toThrow("database down");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  describe("request memo", () => {
    it("verifies once for an action and the re-render of one request", async () => {
      const request = {};
      mocks.headers.mockResolvedValue(request);

      const first = await requireActiveMember();
      const second = await requireActiveMember();

      expect(second).toBe(first);
      expect(mocks.getClaims).toHaveBeenCalledOnce();
      expect(mocks.authorizeActiveMember).toHaveBeenCalledOnce();
      expect(mocks.close).toHaveBeenCalledOnce();
    });

    it("verifies again for a different request", async () => {
      mocks.headers.mockResolvedValueOnce({}).mockResolvedValueOnce({});

      await requireActiveMember();
      await requireActiveMember();

      expect(mocks.getClaims).toHaveBeenCalledTimes(2);
      expect(mocks.authorizeActiveMember).toHaveBeenCalledTimes(2);
    });

    it("shares one pending verification between concurrent callers", async () => {
      const request = {};
      mocks.headers.mockResolvedValue(request);

      const members = await Promise.all([
        requireActiveMember(),
        requireActiveMember(),
        requireMember(),
      ]);

      expect(members).toHaveLength(3);
      expect(mocks.getClaims).toHaveBeenCalledOnce();
      expect(mocks.authorizeActiveMember).toHaveBeenCalledOnce();
    });

    it("projects the shell identity from the memoised Member without verifying again", async () => {
      const request = {};
      mocks.headers.mockResolvedValue(request);

      await requireActiveMember();
      await expect(requireMember()).resolves.toMatchObject({ initials: "AL" });

      expect(mocks.getClaims).toHaveBeenCalledOnce();
      expect(mocks.authorizeActiveMember).toHaveBeenCalledOnce();
    });

    it("keeps a refusal for the rest of the request", async () => {
      const request = {};
      mocks.headers.mockResolvedValue(request);
      mocks.getClaims.mockResolvedValue({
        data: null,
        error: new AuthSessionMissingError(),
      });

      await expect(requireActiveMember()).rejects.toThrow("redirect:/login");
      await expect(requireActiveMember()).rejects.toThrow("redirect:/login");

      expect(mocks.getClaims).toHaveBeenCalledOnce();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    });

    it("still verifies every call when no request store exists", async () => {
      mocks.headers.mockRejectedValue(new Error("outside a request scope"));

      await requireActiveMember();
      await requireActiveMember();

      expect(mocks.getClaims).toHaveBeenCalledTimes(2);
      expect(mocks.authorizeActiveMember).toHaveBeenCalledTimes(2);
    });

    it("resolves the request scope after the connection boundary", async () => {
      await requireActiveMember();

      expect(mocks.connection.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.headers.mock.invocationCallOrder[0] ?? 0,
      );
    });
  });
});

describe("readActiveMember", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    // A fresh request store per call, so each read is a new request.
    mocks.headers.mockImplementation(async () => ({}));
    mocks.redirect.mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.getClaims.mockResolvedValue(verified());
    mocks.createSupabaseServerClient.mockResolvedValue({
      auth: { getClaims: mocks.getClaims, getUser: mocks.getUser },
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue({ close: mocks.close });
    mocks.authorizeActiveMember.mockResolvedValue({
      member: activeMember(),
      ok: true,
    });
  });

  it("answers with the active Member and never redirects", async () => {
    await expect(readActiveMember()).resolves.toEqual({
      member: activeMember(),
      status: "active",
    });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it.each([
    ["no session", { data: null, error: new AuthSessionMissingError() }],
    ["no claims and no error", { data: null, error: null }],
    ["an expired token", { data: null, error: new AuthInvalidJwtError("old") }],
  ])(
    "answers unauthenticated for %s without a database",
    async (_name, result) => {
      mocks.getClaims.mockResolvedValue(result);
      await expect(readActiveMember()).resolves.toEqual({
        status: "unauthenticated",
      });
      expect(mocks.redirect).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("answers forbidden for a server-rejected token and for a Member who is not active", async () => {
    mocks.getClaims.mockResolvedValue({
      data: null,
      error: new AuthApiError("gone", 403, "session_not_found"),
    });
    await expect(readActiveMember()).resolves.toEqual({ status: "forbidden" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();

    mocks.getClaims.mockResolvedValue(verified());
    mocks.authorizeActiveMember.mockResolvedValue({
      error: { code: "member_access_denied" },
      ok: false,
    });
    await expect(readActiveMember()).resolves.toEqual({ status: "forbidden" });
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("answers forbidden for claims that are not a verified Google identity", async () => {
    mocks.getClaims.mockResolvedValue(verified({ email: undefined }));
    await expect(readActiveMember()).resolves.toEqual({ status: "forbidden" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("answers unavailable, without the cause's message, when Auth cannot be reached", async () => {
    mocks.getClaims.mockResolvedValue({
      data: null,
      error: new AuthRetryableFetchError("provider detail", 503),
    });
    const read = await readActiveMember();
    expect(read.status).toBe("unavailable");
    expect(JSON.stringify(read)).not.toContain("provider detail");
    mocks.createSupabaseServerClient.mockRejectedValue(new Error("down"));
    expect((await readActiveMember()).status).toBe("unavailable");
  });

  it("answers unavailable when the database check fails, and still closes it", async () => {
    mocks.authorizeActiveMember.mockRejectedValue(new Error("db down"));
    const read = await readActiveMember();
    expect(read.status).toBe("unavailable");
    expect(mocks.close).toHaveBeenCalledOnce();
    await expect(requireActiveMember()).rejects.toThrow("db down");
  });

  it("shares the check with requireActiveMember within one request", async () => {
    const request = {};
    mocks.headers.mockResolvedValue(request);
    await readActiveMember();
    await requireActiveMember();
    expect(mocks.getClaims).toHaveBeenCalledOnce();
  });
});
