import { describe, expect, it } from "vitest";

import { getClientLocale, resolveClientLocale } from "@/i18n/client-locale";
import { defaultLocale, localeCookieName } from "@/i18n/config";

describe("client locale resolution", () => {
  it("reads and decodes the locale preference cookie", () => {
    expect(
      resolveClientLocale(`unrelated=value; ${localeCookieName}=%65%73`, "en"),
    ).toBe("es");
  });

  it("prefers a valid cookie over the document language", () => {
    expect(resolveClientLocale(`${localeCookieName}=en`, "es")).toBe("en");
  });

  it("continues past an invalid duplicate locale cookie", () => {
    expect(
      resolveClientLocale(
        `${localeCookieName}=unsupported; ${localeCookieName}=es`,
        "en",
      ),
    ).toBe("es");
  });

  it.each([
    `${localeCookieName}=unsupported`,
    `${localeCookieName}=%E0%A4%A`,
    "unrelated=value",
    "",
  ])("falls back to a valid document language for %s", (cookieString) => {
    expect(resolveClientLocale(cookieString, "es")).toBe("es");
  });

  it.each([undefined, "", "unsupported", "es-MX"])(
    "falls back to the default locale for document language %s",
    (documentLanguage) => {
      expect(resolveClientLocale("", documentLanguage)).toBe(defaultLocale);
    },
  );

  it("falls back to the document language when browser cookie access throws", () => {
    const previousLanguage = document.documentElement.lang;

    document.documentElement.lang = "es";
    Object.defineProperty(document, "cookie", {
      configurable: true,
      get() {
        throw new DOMException("Blocked", "SecurityError");
      },
    });

    try {
      expect(getClientLocale()).toBe("es");
    } finally {
      Reflect.deleteProperty(document, "cookie");
      document.documentElement.lang = previousLanguage;
    }
  });
});
