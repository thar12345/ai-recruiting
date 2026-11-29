// @vitest-environment node

import { readFile } from "node:fs/promises";

import { convert } from "@asamuzakjp/css-color";
import { describe, expect, it } from "vitest";

import { colourBook } from "@/design-system/colour-registry";

const globalsCss = readFile(
  new URL("../app/globals.css", import.meta.url),
  "utf8",
);

type Rgb = readonly [number, number, number];

const neutralTokens = [
  "--v2-surface",
  "--v2-foreground",
  "--v2-muted-foreground",
  "--v2-subtle",
  "--v2-table-header",
  "--v2-border",
  "--v2-input",
  "--v2-track",
  "--v2-track-foreground",
] as const;

function blockTokens(css: string, selector: string): Map<string, string> {
  const start = css.indexOf("\n" + selector + " {\n");
  if (start === -1)
    throw new Error("globals.css has no " + selector + " block");
  const body = css.slice(start, css.indexOf("\n}", start));
  return new Map(
    [...body.matchAll(/^\s*(--v2-[a-z0-9-]+):\s*([^;]+);$/gm)].map(
      ([, token = "", value = ""]) => [token, value.trim()],
    ),
  );
}

function rgbOf(tokens: Map<string, string>, token: string): Rgb {
  const value = tokens.get(token);
  if (value === undefined) throw new Error("Missing " + token);
  const [red, green, blue] = convert.colorToRgb(value);
  return [red, green, blue];
}

function luminance([red, green, blue]: Rgb): number {
  const [r = 0, g = 0, b = 0] = [red, green, blue].map((channel) => {
    const unit = channel / 255;
    return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(first: Rgb, second: Rgb): number {
  const [lighter, darker] = [luminance(first), luminance(second)].sort(
    (a, b) => b - a,
  ) as [number, number];
  return (lighter + 0.05) / (darker + 0.05);
}

const modes = [
  ["light", ":root"],
  ["dark", ".dark"],
] as const;

describe("/v2 palette", () => {
  describe.each(modes)("%s mode", (_mode, selector) => {
    const textPairs = colourBook.v2.filter(
      (specimen) => specimen.tokens.length === 2,
    );

    it("lists the specimens whose two tokens are a background and its text", () => {
      expect(textPairs.length).toBeGreaterThan(0);
    });

    it.each(textPairs.map((specimen) => [specimen.labelKey, specimen.tokens]))(
      "gives %s text at least 4.5:1 contrast",
      async (_label, tokens) => {
        const palette = blockTokens(await globalsCss, selector);
        const [background = "", text = ""] = tokens;
        expect(
          contrast(rgbOf(palette, background), rgbOf(palette, text)),
        ).toBeGreaterThanOrEqual(4.5);
      },
    );

    it.each([
      "--v2-surface",
      "--v2-table-header",
      "--v2-track",
      "--v2-accent-tint",
    ])("keeps muted text readable on %s", async (surface) => {
      const palette = blockTokens(await globalsCss, selector);
      expect(
        contrast(
          rgbOf(palette, surface),
          rgbOf(palette, "--v2-muted-foreground"),
        ),
      ).toBeGreaterThanOrEqual(4.5);
    });
  });

  describe("dark mode neutrals", () => {
    it("puts the page on pure black", async () => {
      const palette = blockTokens(await globalsCss, ".dark");
      expect(palette.get("--v2-surface")).toBe("#000000");
    });

    it.each(neutralTokens)("keeps %s free of a green cast", async (token) => {
      const [red, green, blue] = rgbOf(
        blockTokens(await globalsCss, ".dark"),
        token,
      );
      expect(green).toBeLessThanOrEqual(Math.max(red, blue));
    });
  });
});
