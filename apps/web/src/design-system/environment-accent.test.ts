// @vitest-environment node

import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import { environmentAccent } from "@/design-system/environment-accent";

describe("environmentAccent", () => {
  it.each([
    ["production", "production"],
    ["staging", "staging"],
    ["local", "local"],
    ["test", "local"],
    ["preview", undefined],
    ["", undefined],
    [undefined, undefined],
  ] as const)("names %s as %s", (appEnv, accent) => {
    expect(environmentAccent(appEnv)).toBe(accent);
  });

  it("keeps one palette in every environment", async () => {
    const css = await readFile(
      new URL("../app/globals.css", import.meta.url),
      "utf8",
    );

    expect(css).not.toContain("data-environment-accent");
  });
});
