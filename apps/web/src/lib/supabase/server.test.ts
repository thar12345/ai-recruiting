// @vitest-environment node

import type { CookieOptions } from "@supabase/ssr";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  cookieGetAll: vi.fn(),
  cookieSet: vi.fn(),
  cookies: vi.fn(),
  createServerClient: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({
      appOrigin: "https://staging.provena.example",
      internalServiceToken: "test-only-internal-service-token-long-enough",
      supabasePublishableKey: "sb_publishable_test_only",
      supabaseUrl: "https://project.supabase.co",
      workflowsInternalBaseUrl: "https://workflows-staging.provena.example",
    }),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: mocks.createServerClient,
}));

vi.mock("next/headers", () => ({
  cookies: mocks.cookies,
}));

import {
  createSupabaseServerClient,
  createWritableSupabaseServerClient,
} from "./server";

type CapturedClientOptions = Readonly<{
  auth: Readonly<{
    experimental: Readonly<{ appendPkceFlowIdToRedirects: boolean }>;
  }>;
  cookieOptions: CookieOptions;
  cookies: Readonly<{
    getAll: () => unknown;
    setAll?: (
      values: ReadonlyArray<
        Readonly<{
          name: string;
          options: CookieOptions;
          value: string;
        }>
      >,
      headers: Readonly<Record<string, string>>,
    ) => void;
  }>;
}>;

function capturedOptions(): CapturedClientOptions {
  const options = mocks.createServerClient.mock.calls.at(-1)?.[2];
  if (options === undefined)
    throw new Error("Expected Supabase client options.");
  return options as CapturedClientOptions;
}

describe("Supabase server client", () => {
  beforeEach(() => {
    mocks.cookieGetAll.mockReturnValue([
      { name: "sb-project-auth-token", value: "test-session" },
    ]);
    mocks.cookies.mockResolvedValue({
      getAll: mocks.cookieGetAll,
      set: mocks.cookieSet,
    });
    mocks.createServerClient.mockReturnValue({ auth: {} });
  });

  it("creates a new read-only PKCE client with hardened server cookies", async () => {
    const client = await createSupabaseServerClient();
    const options = capturedOptions();

    expect(client).toEqual({ auth: {} });
    expect(mocks.createServerClient).toHaveBeenCalledWith(
      "https://project.supabase.co",
      "sb_publishable_test_only",
      expect.any(Object),
    );
    expect(options.auth.experimental.appendPkceFlowIdToRedirects).toBe(true);
    expect(options.cookieOptions).toEqual({
      httpOnly: true,
      path: "/",
      sameSite: "lax",
      secure: true,
    });
    expect(options.cookies.getAll()).toEqual([
      { name: "sb-project-auth-token", value: "test-session" },
    ]);
    expect(options.cookies.setAll).toBeUndefined();

    await createSupabaseServerClient();
    expect(mocks.createServerClient).toHaveBeenCalledTimes(2);
  });

  it("propagates every cookie option and Supabase response header", async () => {
    const context = await createWritableSupabaseServerClient();
    const setAll = capturedOptions().cookies.setAll;
    if (setAll === undefined) throw new Error("Expected a writable adapter.");
    const options = Object.freeze({
      httpOnly: true,
      maxAge: 3_600,
      path: "/",
      priority: "high" as const,
      sameSite: "lax" as const,
      secure: true,
    });

    setAll(
      [
        {
          name: "sb-project-auth-token",
          options,
          value: "updated-session",
        },
      ],
      {
        "Cache-Control":
          "private, no-cache, no-store, must-revalidate, max-age=0",
        Expires: "0",
        Pragma: "no-cache",
      },
    );

    expect(mocks.cookieSet).toHaveBeenCalledWith(
      "sb-project-auth-token",
      "updated-session",
      options,
    );
    expect(context.responseHeaders.get("cache-control")).toBe(
      "private, no-cache, no-store, must-revalidate, max-age=0",
    );
    expect(context.responseHeaders.get("expires")).toBe("0");
    expect(context.responseHeaders.get("pragma")).toBe("no-cache");
  });

  it("commits only the final value when callback cookie writes are deferred", async () => {
    const context = await createWritableSupabaseServerClient({
      deferCookieWrites: true,
    });
    const setAll = capturedOptions().cookies.setAll;
    if (setAll === undefined) throw new Error("Expected a writable adapter.");
    const options = Object.freeze({
      httpOnly: true,
      path: "/",
      sameSite: "lax" as const,
      secure: true,
    });

    setAll(
      [
        {
          name: "sb-project-auth-token.0",
          options,
          value: "unsafe-provider-session",
        },
        {
          name: "sb-project-auth-token.1",
          options,
          value: "unsafe-provider-session-tail",
        },
      ],
      {},
    );
    setAll(
      [
        {
          name: "sb-project-auth-token.0",
          options,
          value: "providerless-session",
        },
        {
          name: "sb-project-auth-token.1",
          options: { ...options, maxAge: 0 },
          value: "",
        },
      ],
      {},
    );

    expect(mocks.cookieSet).not.toHaveBeenCalled();
    expect(capturedOptions().cookies.getAll()).toEqual(
      expect.arrayContaining([
        {
          name: "sb-project-auth-token.0",
          value: "providerless-session",
        },
        { name: "sb-project-auth-token.1", value: "" },
      ]),
    );

    context.commitCookies();

    expect(mocks.cookieSet).toHaveBeenCalledTimes(2);
    expect(mocks.cookieSet).toHaveBeenNthCalledWith(
      1,
      "sb-project-auth-token.0",
      "providerless-session",
      options,
    );
    expect(mocks.cookieSet).toHaveBeenNthCalledWith(
      2,
      "sb-project-auth-token.1",
      "",
      { ...options, maxAge: 0 },
    );
    expect(mocks.cookieSet).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining("unsafe-provider-session"),
      expect.anything(),
    );
  });

  it("can discard every deferred cookie without writing it", async () => {
    const context = await createWritableSupabaseServerClient({
      deferCookieWrites: true,
    });
    const setAll = capturedOptions().cookies.setAll;
    if (setAll === undefined) throw new Error("Expected a writable adapter.");

    setAll(
      [
        {
          name: "sb-project-auth-token",
          options: { path: "/" },
          value: "unsafe-provider-session",
        },
      ],
      {},
    );
    context.discardCookies();
    context.commitCookies();

    expect(mocks.cookieSet).not.toHaveBeenCalled();
  });
});
