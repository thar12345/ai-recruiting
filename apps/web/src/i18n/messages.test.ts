// @vitest-environment node

import { describe, expect, it } from "vitest";

import englishMessages from "../../messages/en.json";
import { locales } from "@/i18n/config";
import { loadMessages } from "@/i18n/messages";

describe("message catalog loading", () => {
  it("loads the English catalog", async () => {
    await expect(loadMessages("en")).resolves.toEqual(englishMessages);
  });

  it("supports English as the only application locale", () => {
    expect(locales).toEqual(["en"]);
  });
});
