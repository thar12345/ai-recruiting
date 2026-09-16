// @vitest-environment node
vi.mock("@/lib/sourcing-read-diagnostics", () => ({
  sourcingReadReporter: async () => mocks.report,
}));

import { normalizeMemberEmail, type ActiveMember } from "@provena/domain";
import {
  AuthApiError,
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
  parseVerifiedGoogleUser: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <Arguments extends readonly unknown[], Result>(
    callback: (...arguments_: Arguments) => Result,
  ) => callback,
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

vi.mock("@/lib/auth/google-identity", () => ({
  parseVerifiedGoogleUser: mocks.parseVerifiedGoogleUser,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: mocks.createSupabaseServerClient,
}));

import { requireMember } from "./require-member";

const authUserId = "00000000-0000-4000-8000-000000000101";
function testMemberEmail() {
  const result = normalizeMemberEmail("member@example.com");
  if (!result.ok) throw new Error("Invalid test member email.");
  return result.value;
}
const memberEmail = testMemberEmail();
const identity = Object.freeze({ authUserId, email: memberEmail });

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
    mocks.redirect.mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.getUser.mockResolvedValue({
      data: { user: { id: authUserId } },
      error: null,
    });
    mocks.createSupabaseServerClient.mockResolvedValue({
      auth: { getClaims: mocks.getClaims, getUser: mocks.getUser },
    });
    mocks.parseVerifiedGoogleUser.mockReturnValue(identity);
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue({ close: mocks.close });
    mocks.authorizeActiveMember.mockResolvedValue({
      member: activeMember(),
      ok: true,
    });
  });

  it("uses a current Auth user and rechecks the active Member", async () => {
    await expect(requireMember()).resolves.toEqual({
      avatarUrl: "https://images.example.test/avatar.png",
      displayName: "Ada Lovelace",
      initials: "AL",
    });

    expect(mocks.connection).toHaveBeenCalledOnce();
    expect(mocks.connection.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.getUser.mock.invocationCallOrder[0] ?? 0,
    );
    expect(mocks.getUser).toHaveBeenCalledOnce();
    expect(mocks.getClaims).not.toHaveBeenCalled();
    expect(mocks.parseVerifiedGoogleUser).toHaveBeenCalledWith({
      id: authUserId,
    });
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
    mocks.getUser.mockResolvedValue({
      data: { user: null },
      error: new AuthSessionMissingError(),
    });

    await expect(requireMember()).rejects.toThrow("redirect:/login");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("sends a server-rejected Auth token to denial instead of a login loop", async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: null },
      error: new AuthApiError("invalid session", 401, "bad_jwt"),
    });

    await expect(requireMember()).rejects.toThrow("redirect:/not-authorized");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("fails unavailable Auth closed without creating a login redirect loop", async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: null },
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
    mocks.getUser.mockRejectedValue(new Error("provider detail"));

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

  it("sends a non-Google user to the fixed denial state", async () => {
    mocks.parseVerifiedGoogleUser.mockReturnValue(null);

    await expect(requireMember()).rejects.toThrow("redirect:/not-authorized");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("closes the database before denying a revoked Member", async () => {
    mocks.authorizeActiveMember.mockResolvedValue({
      error: { code: "member_access_denied", kind: "forbidden" },
      ok: false,
    });

    await expect(requireMember()).rejects.toThrow("redirect:/not-authorized");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("closes the database when the Member lookup fails", async () => {
    mocks.authorizeActiveMember.mockRejectedValue(new Error("database down"));

    await expect(requireMember()).rejects.toThrow("database down");
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
