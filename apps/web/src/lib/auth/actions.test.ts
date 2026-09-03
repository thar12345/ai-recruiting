// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createWritableSupabaseServerClient: vi.fn(),
  redirect: vi.fn(),
  signInWithOAuth: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({
      appOrigin: "https://staging.provena.example",
      internalServiceToken: "test-only-internal-service-token-long-enough",
      supabaseUrl: "https://project.supabase.co",
      workflowsInternalBaseUrl: "https://workflows-staging.provena.example",
    }),
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

vi.mock("@/lib/supabase/server", () => ({
  createWritableSupabaseServerClient: mocks.createWritableSupabaseServerClient,
}));

import { signInWithGoogle, signOut } from "./actions";

const flowId = "flow_id_0123456789";
const codeChallenge = "A".repeat(43);

function authorizationUrl(id: string = flowId): string {
  const callback = new URL("https://staging.provena.example/auth/callback");
  callback.searchParams.set("sb_flow_id", id);
  const authorize = new URL("https://project.supabase.co/auth/v1/authorize");
  authorize.searchParams.set("provider", "google");
  authorize.searchParams.set("redirect_to", callback.href);
  authorize.searchParams.set("code_challenge", codeChallenge);
  authorize.searchParams.set("code_challenge_method", "s256");
  authorize.searchParams.set("scopes", "openid email profile");
  return authorize.href;
}

describe("Auth Server Actions", () => {
  beforeEach(() => {
    mocks.redirect.mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.createWritableSupabaseServerClient.mockResolvedValue({
      responseHeaders: new Headers(),
      supabase: {
        auth: {
          signInWithOAuth: mocks.signInWithOAuth,
          signOut: mocks.signOut,
        },
      },
    });
    mocks.signInWithOAuth.mockResolvedValue({
      data: { flowId, provider: "google", url: authorizationUrl() },
      error: null,
    });
    mocks.signOut.mockResolvedValue({ error: null });
  });

  it("starts the exact Google PKCE callback and redirects outside error handling", async () => {
    const destination = authorizationUrl();

    await expect(signInWithGoogle()).rejects.toThrow(`redirect:${destination}`);
    expect(mocks.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: {
        redirectTo: "https://staging.provena.example/auth/callback",
        scopes: "openid email profile",
        skipBrowserRedirect: true,
      },
    });
    const parsedDestination = new URL(destination);
    expect(parsedDestination.searchParams.getAll("scopes")).toEqual([
      "openid email profile",
    ]);
    expect(parsedDestination.searchParams.has("skip_http_redirect")).toBe(
      false,
    );
    expect(mocks.redirect).toHaveBeenCalledOnce();
  });

  it("rejects a PKCE flow whose callback flow id does not match", async () => {
    mocks.signInWithOAuth.mockResolvedValue({
      data: {
        flowId,
        provider: "google",
        url: authorizationUrl("different_flow_id"),
      },
      error: null,
    });

    await expect(signInWithGoogle()).rejects.toThrow("redirect:/login");
  });

  it("rejects an authorization URL without the exact scopes", async () => {
    const url = new URL(authorizationUrl());
    url.searchParams.delete("scopes");
    mocks.signInWithOAuth.mockResolvedValue({
      data: { flowId, provider: "google", url: url.href },
      error: null,
    });

    await expect(signInWithGoogle()).rejects.toThrow("redirect:/login");
  });

  it("rejects forwarding skip_http_redirect to Google", async () => {
    const url = new URL(authorizationUrl());
    url.searchParams.set("skip_http_redirect", "true");
    mocks.signInWithOAuth.mockResolvedValue({
      data: { flowId, provider: "google", url: url.href },
      error: null,
    });

    await expect(signInWithGoogle()).rejects.toThrow("redirect:/login");
  });

  it("rejects an authorization URL outside the configured Supabase origin", async () => {
    mocks.signInWithOAuth.mockResolvedValue({
      data: {
        flowId,
        provider: "google",
        url: authorizationUrl().replace(
          "https://project.supabase.co",
          "https://attacker.example",
        ),
      },
      error: null,
    });

    await expect(signInWithGoogle()).rejects.toThrow("redirect:/login");
  });

  it("returns to login on an Auth initiation failure", async () => {
    mocks.signInWithOAuth.mockResolvedValue({
      data: { flowId: null, provider: "google", url: null },
      error: new Error("provider unavailable"),
    });

    await expect(signInWithGoogle()).rejects.toThrow("redirect:/login");
  });

  it("signs out only the local session and always returns to login", async () => {
    mocks.signOut.mockRejectedValue(new Error("session already absent"));

    await expect(signOut()).rejects.toThrow("redirect:/login");
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: "local" });
  });
});
