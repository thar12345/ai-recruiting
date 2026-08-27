import { describe, expect, it } from "vitest";

import {
  defaultLocale,
  isAppLocale,
  localeDirections,
  locales,
  resolveAppLocale,
} from "@/i18n/config";

describe("locale configuration", () => {
  it.each(locales)("accepts the configured locale %s", (locale) => {
    expect(isAppLocale(locale)).toBe(true);
    expect(resolveAppLocale(locale)).toBe(locale);
  });

  it.each([undefined, null, "", "fr", 1, {}, []])(
    "falls back for an unsupported locale value",
    (value) => {
      expect(isAppLocale(value)).toBe(false);
      expect(resolveAppLocale(value)).toBe(defaultLocale);
    },
  );

  it("defines text direction for every locale", () => {
    expect(Object.keys(localeDirections).sort()).toEqual([...locales].sort());
  });
});
