import { describe, expect, it } from "vitest";

import {
  sourcingChatMaximumWebSources,
  sourcingChatToolMaximumWebSearchesPerTurn,
  sourcingChatWebSourcesSchema,
  sourcingChatWebSourceSchema,
  webSearchToolName,
} from "../src/index.js";

describe("webSearchToolName and its per-turn caps (F12, PRO-262)", () => {
  it("names the built-in tool and its caps", () => {
    expect(webSearchToolName).toBe("web_search");
    expect(sourcingChatToolMaximumWebSearchesPerTurn).toBe(2);
    expect(sourcingChatMaximumWebSources).toBe(10);
  });
});

describe("sourcingChatWebSourceSchema (F12, PRO-262)", () => {
  it("accepts a titled https source", () => {
    const parsed = sourcingChatWebSourceSchema.safeParse({
      title: "YC W21 batch",
      url: "https://www.ycombinator.com/companies?batch=W21",
    });
    expect(parsed.success).toBe(true);
  });

  it("accepts a null title", () => {
    const parsed = sourcingChatWebSourceSchema.safeParse({
      title: null,
      url: "https://example.com/article",
    });
    expect(parsed.success).toBe(true);
  });

  it("refuses a url over 2048 characters", () => {
    const parsed = sourcingChatWebSourceSchema.safeParse({
      title: null,
      url: `https://example.com/${"a".repeat(2_048)}`,
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses a title over 300 characters", () => {
    const parsed = sourcingChatWebSourceSchema.safeParse({
      title: "a".repeat(301),
      url: "https://example.com/article",
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses an empty title (blank rather than null)", () => {
    const parsed = sourcingChatWebSourceSchema.safeParse({
      title: "",
      url: "https://example.com/article",
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses an unknown property", () => {
    const parsed = sourcingChatWebSourceSchema.safeParse({
      publisher: "example.com",
      title: null,
      url: "https://example.com/article",
    });
    expect(parsed.success).toBe(false);
  });
});

describe("sourcingChatWebSourcesSchema (F12, PRO-262)", () => {
  it("accepts an empty list", () => {
    expect(sourcingChatWebSourcesSchema.safeParse([]).success).toBe(true);
  });

  it("accepts exactly ten sources", () => {
    const sources = Array.from({ length: 10 }, (_, index) => ({
      title: null,
      url: `https://example.com/${index}`,
    }));
    expect(sourcingChatWebSourcesSchema.safeParse(sources).success).toBe(true);
  });

  it("refuses eleven sources", () => {
    const sources = Array.from({ length: 11 }, (_, index) => ({
      title: null,
      url: `https://example.com/${index}`,
    }));
    expect(sourcingChatWebSourcesSchema.safeParse(sources).success).toBe(
      false,
    );
  });
});
