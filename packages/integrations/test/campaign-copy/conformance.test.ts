import { describe, expect, it } from "vitest";

import {
  campaignBodyMaximumCharacters,
  campaignCopyConformanceCases,
} from "@provena/domain";

import { campaignBodySanitizer } from "../../src/campaign-copy/sanitizer.js";

describe("campaign body sanitizer, over parse5", () => {
  it.each(campaignCopyConformanceCases)("$name", ({ expected, source }) => {
    const result = campaignBodySanitizer.sanitizeBody(source);

    if (!expected.ok) {
      expect(result).toStrictEqual({
        ok: false,
        refusals: expected.refusals,
      });
      return;
    }

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.html).toBe(expected.html);
    expect(result.links).toStrictEqual(expected.links);
    expect(result.variables).toStrictEqual(expected.variables);
  });

  it.each(campaignCopyConformanceCases)(
    "is idempotent: $name",
    ({ source }) => {
      const once = campaignBodySanitizer.sanitizeBody(source);
      if (!once.ok) return;
      const twice = campaignBodySanitizer.sanitizeBody(once.html);
      expect(twice.ok).toBe(true);
      if (!twice.ok) return;
      expect(twice.html).toBe(once.html);
    },
  );

  it("renders every kept body from the model rather than from its markup", () => {
    for (const { source } of campaignCopyConformanceCases) {
      const result = campaignBodySanitizer.sanitizeBody(source);
      if (!result.ok) continue;
      const blocks = result.model.map((block) => block.kind);
      expect(blocks.length).toBeGreaterThan(0);
      expect(
        blocks.every((kind) => kind === "list" || kind === "paragraph"),
      ).toBe(true);
    }
  });

  it("keeps a body at the bound and refuses the character past it", () => {
    const atLimit = `<p>${"a".repeat(campaignBodyMaximumCharacters - 7)}</p>`;
    const kept = campaignBodySanitizer.sanitizeBody(atLimit);
    expect(kept.ok).toBe(true);
    if (kept.ok) expect(kept.html).toHaveLength(campaignBodyMaximumCharacters);

    const refused = campaignBodySanitizer.sanitizeBody(`${atLimit}<p>a</p>`);
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.refusals.map((refusal) => refusal.code)).toStrictEqual([
        "body_too_long",
      ]);
    }
  });
});
