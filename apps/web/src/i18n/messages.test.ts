// @vitest-environment node

import { describe, expect, it } from "vitest";

import englishMessages from "../../messages/en.json";
import spanishMessages from "../../messages/es.json";
import { locales } from "@/i18n/config";
import { loadMessages } from "@/i18n/messages";

describe("message catalog loading", () => {
  it.each([
    ["en", englishMessages],
    ["es", spanishMessages],
  ] as const)("loads the configured %s catalog", async (locale, expected) => {
    await expect(loadMessages(locale)).resolves.toEqual(expected);
  });

  it("keeps a translated canary distinct from the reference catalog", () => {
    expect(locales).toEqual(["en", "es"]);
    expect(spanishMessages.HomePage.status).not.toBe(
      englishMessages.HomePage.status,
    );
  });
});
