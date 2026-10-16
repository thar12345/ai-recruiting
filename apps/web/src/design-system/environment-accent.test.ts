// @vitest-environment node

import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import { environmentAccent } from "@/design-system/environment-accent";

const globalsCss = readFile(
  new URL("../app/globals.css", import.meta.url),
  "utf8",
);

function blockTokens(css: string, selector: string): Map<string, string> {
  const start = css.indexOf("\n" + selector + " {\n");
  if (start === -1)
    throw new Error("globals.css has no " + selector + " block");
  const body = css.slice(start, css.indexOf("\n}", start));
  return new Map(
    [...body.matchAll(/^\s*(--[a-z0-9-]+):\s*(#[0-9a-f]{6});$/gim)].map(
      ([, token = "", value = ""]) => [token, value.toLowerCase()],
    ),
  );
}

/**
 * True for the brand gold family: a warm hue with clear chroma. The warm-grey
 * neutrals (surfaces, borders, muted text) stay at a chroma of 21 or less, so
 * they are not accents and keep their values in every environment.
 */
function isGold(hex: string): boolean {
  const [red, green, blue] = [1, 3, 5].map((index) =>
    Number.parseInt(hex.slice(index, index + 2), 16),
  ) as [number, number, number];
  const max = Math.max(red, green, blue);
  const chroma = max - Math.min(red, green, blue);
  if (chroma < 22) return false;

  const hue =
    max === red
      ? (((green - blue) / chroma) % 6) * 60
      : max === green
        ? ((blue - red) / chroma + 2) * 60
        : ((red - green) / chroma + 4) * 60;
  const degrees = hue < 0 ? hue + 360 : hue;
  return degrees >= 15 && degrees <= 60;
}

describe("environmentAccent", () => {
  it.each([
    ["production", "production"],
    ["staging", "staging"],
    ["local", "local"],
    ["test", "local"],
    ["preview", undefined],
    ["", undefined],
    [undefined, undefined],
  ] as const)("gives %s the %s accent", (appEnv, accent) => {
    expect(environmentAccent(appEnv)).toBe(accent);
  });

  it("styles every non-staging accent in globals.css", async () => {
    const css = await globalsCss;

    for (const accent of ["production", "local"]) {
      expect(css).toContain(`:root[data-environment-accent="${accent}"] {`);
      expect(css).toContain(
        `:root.dark[data-environment-accent="${accent}"] {`,
      );
    }
    expect(css).not.toContain('data-environment-accent="staging"');
  });

  it.each([
    ["production", ":root"],
    ["production", ".dark"],
    ["local", ":root"],
    ["local", ".dark"],
  ] as const)(
    "gives the %s accent a non-gold value for every gold %s token",
    async (accent, mode) => {
      const css = await globalsCss;
      const goldTokens = [...blockTokens(css, mode)]
        .filter(([, value]) => isGold(value))
        .map(([token]) => token);
      const overrides = blockTokens(
        css,
        (mode === ".dark" ? ":root.dark" : ":root") +
          '[data-environment-accent="' +
          accent +
          '"]',
      );

      expect(goldTokens).toContain("--primary");
      expect(goldTokens).toContain("--warning");
      for (const token of goldTokens) {
        const override = overrides.get(token);
        expect(override, token).toBeDefined();
        expect(isGold(override ?? ""), token).toBe(false);
      }
    },
  );
});
