import { describe, expect, it } from "vitest";

import {
  cutToJsonBytes,
  fitTextItems,
  jsonByteLength,
  maskedExcerpt,
  maskedText,
} from "../src/model-text.js";

describe("jsonByteLength", () => {
  it("counts the bytes of the JSON form, quotes and escapes included", () => {
    expect(jsonByteLength("ab")).toBe(4);
    expect(jsonByteLength('a"b')).toBe(6);
    expect(jsonByteLength("\u0001")).toBe(8);
    expect(jsonByteLength("界")).toBe(5);
    expect(jsonByteLength("😀")).toBe(6);
  });
});

describe("cutToJsonBytes", () => {
  it("leaves a text that fits alone", () => {
    expect(cutToJsonBytes("short", 100)).toBe("short");
  });

  it.each([
    "x".repeat(500),
    "界".repeat(500),
    "😀".repeat(500),
    '"'.repeat(500),
    "\u0001".repeat(500),
  ])("cuts to the budget without splitting a code point", (text) => {
    for (const budget of [8, 9, 17, 100, 333]) {
      const cut = cutToJsonBytes(text, budget);

      expect(jsonByteLength(cut)).toBeLessThanOrEqual(budget);
      expect(cut.endsWith("…")).toBe(true);
      expect(cut).not.toMatch(/[\ud800-\udbff]$/u);
      expect(cut).not.toMatch(/^[\udc00-\udfff]/u);
    }
  });
});

describe("maskedText", () => {
  it("masks before it cuts, so a cut cannot leave half an address behind", () => {
    const text = `${"a".repeat(30)} synthetic.candidate@example.com`;

    const masked = maskedText(text, 45);

    expect(masked).toBe(`${"a".repeat(30)} [redacted]`);
    const cut = maskedText(text, 35);
    expect(cut.length).toBeLessThanOrEqual(35);
    expect(cut).not.toContain("@");
    expect(cut).not.toContain("synthetic");
  });
});

describe("maskedExcerpt", () => {
  const address = "pat.quillfeather@mailhost.test";

  it("masks an address across the cut before it cuts", () => {
    const text = `${"a".repeat(580)} ${address} and more words after it`;

    const excerpt = maskedExcerpt(text, 600, false);

    expect(excerpt.text.length).toBeLessThanOrEqual(600);
    expect(excerpt.text).toContain("[redacted]");
    expect(excerpt.text).not.toContain("quillfeather");
    expect(excerpt.cut).toBe(true);
  });

  it("keeps a text whole when masking leaves it inside the cut", () => {
    const text = `${address} ${address} ${"a".repeat(540)}`;

    const excerpt = maskedExcerpt(text, 600, false);

    expect(excerpt).toEqual({
      cut: false,
      text: `[redacted] [redacted] ${"a".repeat(540)}`,
    });
  });

  it("reports a cut the source made even when the rest fits", () => {
    const text = `${address} ${address} and the words the door cut off`;

    const excerpt = maskedExcerpt(text, 600, true);

    expect(excerpt.cut).toBe(true);
  });

  it("drops the last word of a source cut, which may be half an address", () => {
    const text = `Write to ${address.slice(0, 16)}`;

    expect(maskedExcerpt(text, 600, true).text).toBe("Write to ");
    expect(maskedExcerpt(text, 600, false).text).toBe(text);
  });

  it("cuts astral characters by UTF-16 units without splitting a pair", () => {
    const excerpt = maskedExcerpt("\u{1F680}".repeat(400), 601, false);

    expect(excerpt.text.length).toBeLessThanOrEqual(601);
    expect(excerpt.text.endsWith("…")).toBe(true);
    expect(excerpt.text).not.toMatch(/[\ud800-\udbff]…$/u);
    expect(excerpt.cut).toBe(true);
  });
});

describe("fitTextItems", () => {
  const items = Array.from({ length: 10 }, (_, index) => ({
    section: "must_have",
    text: `Item ${String(index)} ${"x".repeat(60)}`,
  }));

  it("keeps every item that fits and says nothing was cut", () => {
    const fitted = fitTextItems(items, 10_000);

    expect(fitted.items).toEqual(items);
    expect(fitted.truncated).toBe(false);
  });

  it("keeps leading items inside the budget and cuts the first that does not fit", () => {
    const budget = 400;

    const fitted = fitTextItems(items, budget);

    expect(fitted.truncated).toBe(true);
    expect(fitted.items.length).toBeGreaterThan(1);
    expect(fitted.items.length).toBeLessThan(items.length);
    expect(jsonByteLength(fitted.items)).toBeLessThanOrEqual(budget + 2);
    expect(fitted.items[0]).toEqual(items[0]);
  });

  it("drops the item that does not fit when too little room is left for any text", () => {
    const first = fitTextItems(items, jsonByteLength(items[0]) + 1);

    expect(first.items).toEqual([items[0]]);
    expect(first.truncated).toBe(true);
    expect(fitTextItems(items, 0)).toEqual({ items: [], truncated: true });
    expect(fitTextItems([], 0)).toEqual({ items: [], truncated: false });
  });
});
