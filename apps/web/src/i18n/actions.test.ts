// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

import { localeCookieMaxAge, localeCookieName, locales } from "@/i18n/config";

const cookieMocks = vi.hoisted(() => ({
  cookies: vi.fn(),
  set: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: cookieMocks.cookies,
}));

import { setLocalePreference } from "@/i18n/actions";

describe("setLocalePreference", () => {
  beforeEach(() => {
    cookieMocks.cookies.mockResolvedValue({ set: cookieMocks.set });
  });

  it.each(locales)("persists the supported locale %s", async (locale) => {
    await expect(setLocalePreference(locale)).resolves.toBe(true);

    expect(cookieMocks.cookies).toHaveBeenCalledOnce();
    expect(cookieMocks.set).toHaveBeenCalledWith(localeCookieName, locale, {
      httpOnly: false,
      maxAge: localeCookieMaxAge,
      path: "/",
      sameSite: "lax",
      secure: false,
    });
  });

  it.each(["", "fr", "EN", "en-US"])(
    "rejects unsupported locale input %j without mutating cookies",
    async (candidate) => {
      await expect(setLocalePreference(candidate)).resolves.toBe(false);

      expect(cookieMocks.cookies).not.toHaveBeenCalled();
      expect(cookieMocks.set).not.toHaveBeenCalled();
    },
  );
});
